# SECOP II ELT Pipeline — Project Notes

Reference document. Everything we decided, why we decided it, and the concepts behind it.
Keep this in the repo root. Update it when decisions change.
**Also uploaded to the Claude project knowledge** — chats in a project do not share
conversation history, so this file is the handoff between them.

---

## 0. How this project is being guided

*Read this first if you are a new chat picking up the project.*

### Working format

Every step follows the same loop:

1. **Concept** — what we're about to build and why it exists
2. **I write the file** — not paste a finished one. Claude describes what goes in it and why
3. **I run the command** — every command is mine to run
4. **We verify together** — I paste the output, we confirm before moving on

Claude does **not** hand over completed files to copy-paste. The point is that I understand
every line before it lands in the repo.

### What NOT to re-explain

I have production experience with Python and AWS (Django POS on ECS / DynamoDB / S3 / Cognito),
and theoretical grounding from the DataTalksClub Data Engineering Zoomcamp. I already know what
these things *are*:

Docker · Terraform · BigQuery · dbt · Spark · Kafka · Git · SQL basics · REST APIs · cloud IAM

**Do not define the technology.** Do not write "Terraform is an infrastructure-as-code tool."

### What TO explain

- **What we are writing right now** — what this specific file does, what each block is for, why each argument has the value it has
- **The trade-off behind every decision** — not just the recommendation, but what we gave up
- **The failure mode being avoided** — what breaks if we do it the obvious way instead
- **Anything non-obvious about the specific tool**, e.g. why `bigquery.jobUser` must be granted at project level while `dataEditor` is granted per dataset

### Exceptions — explain these fully, from scratch

- **Apache Airflow.** Never used it. DAGs, operators, scheduler, executors, XCom, sensors, backfills — all of it needs building up from zero.
- **SQL window functions and CTEs.** Comfortable with SQL generally, not with these. Needed for deduplication and the mart models.

### Tone

Direct and critical. Flag bad practices explicitly, including Claude's own earlier advice when
it turns out to be wrong (see section 5 — this has happened four times and the corrections are
part of the value). Push back on scope creep. Do not validate a choice just because I made it.

### Standing priorities

These are treated as first-class, not afterthoughts, because they are the strongest interview
signals:

- **Data quality** — tests, not hope
- **Incremental loading strategy** — correctness at the boundaries
- **BigQuery cost awareness** — partitioning and clustering reasoning, even where the bill is trivial

### Fixed stack — do not propose alternatives unless something is genuinely broken

| Layer | Tool |
|---|---|
| Extraction | Python (SoQL pagination against the Socrata API) |
| Storage | Google Cloud Storage |
| Warehouse | BigQuery |
| Transformation | dbt |
| Orchestration | Apache Airflow (**local Docker Compose**, not Composer) |
| Infrastructure | Docker + Terraform |
| Backend | FastAPI on Cloud Run |
| Frontend | React / Next.js + Tailwind + Recharts or D3, on Vercel |

Tool choices are justified by **hireability** — the option most requested in job postings beats
the newest or most elegant one when both work.

### Where we are right now

**Phase: Terraform, step 4 of ~6.**

Done: state bucket created by hand, `terraform init` succeeded, provider v6.50.0 locked,
`versions.tf` written.

In progress: `main.tf` with the GCS data lake bucket, then the `plan` → `apply` → `plan` cycle
to demonstrate state and drift detection.

Next: BigQuery datasets via `for_each`, then service accounts and least-privilege IAM.

---

## 1. What we're building, in one paragraph

Colombia publishes every public contract it signs to an open data portal. There are 5.87 million
of them. We're building an automated system that copies that data into Google Cloud every day,
cleans it up, and puts a dashboard on top so you can answer questions like "which departments
spend the most on consulting contracts?"

The point isn't the dashboard. The point is that the *machinery* behind it — the copying, the
cleaning, the scheduling, the error handling — is built the way a real company would build it.
That's what gets you hired.

---

## 2. The concepts, in plain language

### ELT (and why not ETL)

Two ways to move data:

- **ETL** = Extract, Transform, Load. Clean the data *before* storing it.
- **ELT** = Extract, Load, Transform. Store the raw mess first, clean it *afterwards* inside
  the database.

We're doing ELT. The reason is simple: **if you clean before storing, you can never recover
what you threw away.** Suppose your cleaning code has a bug and it silently drops 5% of rows.
With ETL, those rows are gone. With ELT, the raw copy is still sitting there — you fix the
cleaning code and re-run it.

Storage is cheap. Mistakes are expensive. Store first, clean second.

### Metadata

Metadata is *data about the data*. Not the contracts themselves — the description of what
the contracts look like: how many columns, what type each one is, how many are empty, what
values they contain.

**Why it matters so much here:** almost every important decision in this project depends on
facts about the data that you can't guess. For example:

- Can I use this date column to track changes? → depends on how many rows have it empty.
- Can I use this ID as a unique key? → depends on whether it actually repeats.
- How should I organize the table in BigQuery for cheap queries? → depends on the date range
  and how many distinct values each column has.

Every one of those is *irreversible or expensive to change later.* Organizing a BigQuery table
the wrong way means recreating it and reloading 5.87 million rows.

So: **profile before you build.** We spent four rounds of shell commands answering these
questions before writing a single line of pipeline code. That sequence — check first, then
build — is itself the thing worth showing an interviewer.

### Watermark (and incremental loading)

The naive way to keep your copy fresh: delete everything and re-download all 5.87M rows daily.
Works, but it's ~1000× more work than necessary, since only ~6,000 contracts change per day.

The smart way: remember the timestamp of the last thing you downloaded, and next time only ask
for things newer than that. **That remembered timestamp is called a watermark.**

Think of it as a bookmark in a book. You don't re-read from page one every night — you open at
the bookmark and read forward.

The hard part is choosing *which* date column to bookmark on. There are two very different
kinds of date in any dataset:

- **Business dates** — when something happened in the real world. "Contract signed on
  2022-11-01." These never change once set.
- **Record dates** — when the row itself was last modified in the system. "This row was updated
  at 09:15 today."

**You must bookmark on a record date, not a business date.** A contract signed in 2019 can still
get payment updates today. If you bookmark on the signature date, you download that contract once
in 2019 and never see any of its updates again — silently, with no error.

This is the single most common mistake in incremental pipelines, and it fails quietly. Nobody
notices for months.

### Pagination

The API won't hand you 5.87 million rows at once. It gives you pages — 25,000 rows at a time.
Two ways to walk through the pages:

**Offset pagination** — "give me rows 50,000 to 75,000." Simple, but the server has to count
through the first 50,000 rows to find where to start. Deep into a large dataset this gets slow,
then times out.

**Keyset pagination** — "give me the next 25,000 rows *after* the one with ID `CO1.PCCNTR.500`."
The server jumps straight there using an index. Stays fast no matter how deep you go.

We're using keyset. Same amount of code, better behavior. *(We tested offset too and it works —
it's the fallback.)*

**The critical rule with either method:** you must explicitly tell the API what order to return
rows in. If you don't, the server can return them in a different order each time, and rows will
silently duplicate or vanish at page boundaries. Your row counts will still look plausible.
Your data will be wrong.

### Partitioning and clustering (how BigQuery charges you)

BigQuery bills by **how much data your query reads**, not how long it runs. So the goal is to
make queries read as little as possible.

**Partitioning** = physically splitting a table into chunks by date. If your table is split by
month and you query "January 2025," BigQuery reads one chunk instead of all 132. Roughly a
100× cost reduction on that query.

**Clustering** = sorting the data inside each chunk by some columns. If it's sorted by
department, a query filtering on "Antioquia" can skip most of the file.

Analogy: partitioning is separate filing cabinets, one per month. Clustering is keeping the
folders inside each cabinet alphabetized.

**Both are set when you create the table and can't be changed afterward without rebuilding it.**
That's why we profiled the date ranges and column cardinalities first.

For this project the actual cost is under a dollar a month, so none of this saves real money.
We do it anyway because "did this person think about query cost?" is something interviewers
specifically probe for.

### Idempotency

A fancy word for: **running the same job twice produces the same result as running it once.**

This matters because jobs fail halfway. The network drops, the API times out, your laptop
sleeps. If re-running a failed job creates duplicate rows, every failure becomes a manual
cleanup. If re-running is safe, failures become a non-event — the scheduler just retries.

We get this by writing each day's data to a fixed, predictable location that gets *overwritten*
rather than appended to.

### Full replace vs. change tracking (CDC)

Some data sources tell you what changed: "these 500 rows were modified since you last asked."
That's called **change data capture (CDC)**, and it makes incremental loading easy.

Others just wipe the whole dataset and re-upload it from scratch every night. From the outside,
*everything* looks like it changed, so you learn nothing.

**Colombia's portal does the second one.** We proved it (see below). This is the biggest
constraint on the project and it's why our incremental strategy has to be cleverer than usual.

---

## 3. What we actually found out about this dataset

Everything below came from the shell commands you ran, not from assumptions.

### The size

| | |
|---|---|
| Total rows | **5,869,822** |
| Columns | **85** |
| Date range of signatures | 2015-06-11 → 2026-07-23 |
| New contracts per day (2026 rate) | ~3,260 |
| Estimated raw size | ~10 GB JSON, ~3 GB in BigQuery |
| Estimated monthly cost | **under $1** |

### The dataset is wiped and re-uploaded every day

This was the big finding. We asked the API for its internal row timestamps and got:

```
":created_at": "2026-07-24T08:28:05.805Z"
":updated_at": "2026-07-24T08:28:05.805Z"
min(:updated_at) == max(:updated_at)   ← identical across all 5.87M rows
```

All 5.87 million rows created and updated at the exact same millisecond. That only happens if
the publisher deletes everything and re-uploads it in one shot.

**Three consequences:**

1. The platform's own "last updated" field is useless to us — it says *everything* changed today.
2. The platform's internal row IDs are **not stable** between days. Never store them as keys.
3. We got something useful for free: the refresh happens around **08:28 UTC (03:28 Bogotá)**,
   which tells us when to schedule our job. And since every row shares one timestamp, we can use
   it as a **fingerprint** — check it before and after our download, and if it changed, our
   download spanned a refresh and is inconsistent, so we discard and retry.

That last point is worth noticing: the flaw that broke our preferred approach handed us a free
correctness check instead.

### The "last updated" column is 42% empty

`ultima_actualizacion` is the publisher's own last-modified column. Where it exists it's real
and useful (values spread properly across 2016–2026). But 2.46 million rows don't have it.

### But we found something better

Comparing the counts revealed a clean mathematical relationship:

```
rows with a signature date                  = 5,448,539
rows with a last-updated date               = 3,406,185
rows with neither                           =   421,283
5,869,822 − 421,283 = 5,448,539  ✓
```

**Every row that has a last-updated date also has a signature date.** So the signature date
defines everything we can reach, and last-updated refines it.

### The 421,283 unreachable rows are not a problem

We matched them against the contract-status counts:

```
Borrador (draft)          243,438
Cancelado (cancelled)     110,320
enviado Proveedor          43,320
En aprobación              24,916
                        ─────────
                          421,994   ≈ the 421,283 unreachable rows
```

**They're unsigned contracts.** Drafts and cancellations don't have a signature date because
they were never signed. Excluding them isn't data loss — it's correct scoping. And when a draft
does get signed, it gets a fresh signature date and our pipeline picks it up right away.

This reframes the README line from *"7% of data is missing"* to *"pipeline covers signed
contracts; pre-signature states are captured by the periodic full refresh."*

### The contract ID is *almost* unique

```
5,869,822 total − 5,869,513 distinct = 309 duplicates  (0.005%)
```

We pulled one duplicated pair and compared: **byte-for-byte identical across all 84 fields.**
Not different versions of the same contract — just accidental double-entry by the source.

Good news: dropping one copy of an identical pair loses nothing. We keep the first and add an
automated test that counts duplicates, so if it ever grows we find out.

The other candidate ID, `referencia_del_contrato`, is unusable — it's free text, and the value
`-` appears **98 times**. Display only.

### Several date columns contain impossible values

| Column | Earliest | Latest |
|---|---|---|
| `fecha_de_inicio_del_contrato` | **year 19** | 2035 |
| `fecha_de_fin_del_contrato` | **year 25** | **year 8201** |
| `fecha_fin_liquidacion` | 2012 | **year 3033** |
| `fecha_de_notificaci_n_de_prorrogaci_n` | year 21 | **year 2925** |

Typing errors by whoever entered them. This has a hard consequence: **BigQuery refuses to create
a partitioned table if the partition column has values outside 1960–2159.** The load doesn't put
them in a junk bucket — it *fails*.

So we partition only on `fecha_de_firma`, which is the one date column with a clean range. The
others load fine as ordinary columns; we just null out the impossible ones during cleaning and
count how many we nulled.

### The text categories are inconsistent

The source mixes capitalization within the same column:

- `estado_contrato`: `Cerrado`, `Modificado` — but also `terminado`, `cedido`, `enviado Proveedor`
- `sector`: `Educación Nacional` — but also `defensa`, `deportes`, `agricultura`, `interior`

And there's a real semantic bug: **`Corporación Autónoma` appears as a value in both `orden` and
`rama`** (997,601 rows). Two different columns sharing a value that only belongs in one.

Free work for the cleaning layer, and free automated tests.

### Other traps we spotted early

- **`urlproceso` is a nested object**, not a plain string: `{"url": "https://..."}`.
- **One address field contains line breaks inside the value.** This decided our file format:
  **JSON, not CSV.** CSV would have produced corrupted rows that we'd have discovered weeks later.
- **`nit_entidad` is stored as a number.** It's an identifier, not a quantity — leading zeros get
  destroyed. Convert to text during cleaning.
- **Dates have no timezone** (`2022-11-01T00:00:00.000`). Load as `DATETIME`, not `TIMESTAMP`.
  `TIMESTAMP` forces a UTC assumption that isn't in the source and causes silent one-day shifts.
- **How many distinct values:** departments 34, sectors 26, entities 6,425. These numbers decided
  the clustering choice.

---

## 4. Every decision, and why

### Tooling

| Decision | Why | Trade-off accepted |
|---|---|---|
| **uv** over pip | Real lockfile; `pip freeze` mixes what you asked for with what got pulled in | Newer tool, but reversible in 30 seconds |
| **Python 3.12**, not 3.13/3.14 | Airflow and dbt both support 3.12 cleanly | Not the newest — deliberately |
| Renamed folder to `secop2-elt` | Spaces in paths break Docker mounts, Airflow, shell scripts | Pretty name lives in the README instead |
| Socrata app token | Moves you off the shared rate-limit pool | Five minutes of setup |

### Extraction

| Decision | Why |
|---|---|
| **Keyset pagination** on `id_contrato` | Stays fast at any depth; offset degrades |
| **Explicit `$order` always** | Without it the API can silently reorder between pages → duplicates and gaps |
| **Page size 25,000** | 50,000 was tested with one column; real pages are 85 columns ≈ 45 MB |
| **Window by month** | Each month is an independent, retryable unit; keeps offsets shallow |
| **7-day lookback on incremental** | Late-arriving records are certain. Overlap is free (safe re-runs); a gap loses data permanently |
| **Watermark stored in BigQuery**, not in Airflow | Queryable and auditable independent of the scheduler |
| **Fingerprint check** before/after each run | Detects a run that spanned the source's daily wipe |

### Storage

| Decision | Why |
|---|---|
| **Gzipped JSON Lines** in Cloud Storage | Forced by line breaks inside field values; also BigQuery's native format |
| Fixed path per day (`ingestion_date=.../`) | Re-running overwrites instead of duplicating → safe retries |
| **Raw table: append-only, partitioned by load date** | Immutable audit log |
| **90-day expiry on raw** | Monthly full refreshes add 5.87M rows each; without expiry it grows forever |
| **Clean tables: partitioned monthly on `fecha_de_firma`** | ~132 partitions. Daily would be ~4,000 partitions of ~1,600 rows — pure overhead |
| **Clustered on** `departamento, tipo_de_contrato, nombre_entidad` | Most-filtered first; entity has 6,425 values which makes drill-downs cheap |
| **Not clustered on** `origen_de_los_recursos` | Only 2 distinct values — skips nothing |

### Architecture

| Decision | Why |
|---|---|
| **Airflow runs Docker images, holds no pipeline code** | Airflow and dbt have genuinely incompatible dependencies. Merging them is the anti-pattern reviewers look for |
| **Four separate dependency files** (extraction / dbt / Airflow / dashboard) | Makes the isolation visible in the repo |
| **`src/` layout** | A flat layout lets tests pass locally and fail in the container |
| **Build Airflow fifth, not first** | Orchestrating a pipeline that doesn't work yet is how portfolio projects die |
| **Secrets in `.env` + Secret Manager from day one** | The Socrata token is harmless, but you're building the habit for the GCP key that isn't |

### Scope — things we deliberately said no to

- **Historical state tracking (dbt snapshots).** Genuinely interesting — contract status moves
  `Borrador → En ejecución → Modificado → Cerrado`. Would eat two weeks. **v2 at the earliest.**
- **Parallel downloading.** Sequential finishes a full backfill in under an hour.
- **Automatic schema-change migration.** The pinned schema file plus a `git diff` is enough.

A finished pipeline with one documented limitation beats an unfinished one with an elegant
history model.

---

## 5. Things I got wrong, and the correction

Keeping these because the *pattern* matters more than the individual mistakes.

| I said | Reality |
|---|---|
| The API's built-in profiling stats would give us free data quality info | **Empty for all 85 columns.** We had to buy the profile with ~20 explicit queries |
| Everything would be stored as text | **Wrong, and good news** — dates and numbers are properly typed |
| `pip freeze > requirements.txt` | Bad practice. Corrected to uv with a real lockfile |
| The `$order=:id` test result looked suspicious | **It was fine.** Sorted by internal insertion order, which matched natural order. Worth testing anyway — the failure mode would have been silent |

**The lesson in all four:** verify against the actual system rather than trusting what
*should* be true. That applies to my advice as much as to the API's documentation.

---

## 6. Known limitations to put in the README

Write these down honestly. Stating a limitation precisely reads as senior; pretending it doesn't
exist reads as junior.

1. **Updates to old contracts may be missed.** The source offers no change tracking. A contract
   signed in 2019 that gets a payment update today, with no last-updated value, is invisible to
   the daily job. Mitigated by a periodic full refresh.
2. **Unsigned contracts are excluded from incremental** (drafts, cancellations — 421,283 rows).
   Captured by the full refresh.
3. **Data freshness lag:** up to 24 hours, since the source refreshes once daily at ~08:28 UTC.
4. **309 exact duplicate rows** at source. Deduplicated by keeping the first; tracked by a test.
5. **Impossible dates** (year 19, year 8201) are nulled during cleaning; the count is reported.

---

## 7. Where we are and what's next

### Locked project decisions

| | Decision |
|---|---|
| GCP project | `secop2-project`, billing enabled, free trial + ~$25 USD added |
| Region | `us-central1` (GCS, BigQuery and Artifact Registry all colocated) |
| Airflow | **Local, in Docker Compose.** Not Cloud Composer — Composer is $300–400/month even idle |
| Budget guard | $20/month budget alert at 50 / 90 / 100% |
| Python | 3.12 (Airflow and dbt do not support 3.14) |
| Target audience | **US / international internships.** Frame the README around method, not geography |
| Timeline | ~10–11 weeks at 10–12 hrs/week |

### Estimated schedule

| Phase | Time |
|---|---|
| Terraform | 1 week |
| Extractor + full backfill | 2 weeks |
| dbt models and tests | 2 weeks |
| Airflow | 2 weeks |
| Dashboard (FastAPI + Next.js) | 2–3 weeks |
| README, architecture diagram, polish | 1 week |

### What the dashboard and backend are for

The profiling revealed the story before any dashboard existed:

```
Contratación directa             4,472,177   (76.2%)
Contratación régimen especial      786,671   (13.4%)
Mínima cuantía                     327,280    (5.6%)
Licitación pública                  15,350    (0.3%)  ← open competitive bidding
```

**Three quarters of Colombian public contracts are awarded directly, without competition.
Open public tender is 0.3%.** Direct contracting is legal and often legitimate — professional
services, genuine urgency — but the *rate* is a standard procurement-integrity indicator and it
varies enormously between entities. That variation is what the dashboard exposes.

The angle is **procurement risk indicators**, not general spending statistics. Charts of "total
spend by department" are what every open-data portfolio project already does.

Framing note for an international audience: lead with the method ("procurement risk patterns
across 5.9M public contracts"), not the country.

---

#### Q1 — Direct-contracting rate by entity

*Which of the 6,425 entities compete for contracts, and which never do?*

| | |
|---|---|
| **Metric** | % of contracts, and % of total value, awarded via `Contratación directa` |
| **Columns** | `modalidad_de_contratacion`, `nombre_entidad`, `nit_entidad`, `departamento`, `fecha_de_firma`, `valor_del_contrato` |
| **Endpoint** | `GET /api/entities/direct-rate?departamento=&year=&min_contracts=` |
| **Trap** | An entity with 3 contracts, all direct, shows 100%. Enforce a minimum contract count or the ranking is dominated by noise. |
| **Trap** | Report rate by **value** as well as by count — a hundred small competitive contracts plus one huge direct one is a very different picture from the reverse. |

#### Q2 — Supplier concentration

*How much of an entity's spending goes to a single supplier?*

| | |
|---|---|
| **Metric** | Top-supplier share of an entity's total contracted value |
| **Columns** | `documento_proveedor`, `proveedor_adjudicado`, `nit_entidad`, `valor_del_contrato` |
| **Endpoint** | `GET /api/entities/{nit}/suppliers` |
| **Trap** | Join on `documento_proveedor` (the ID), never on `proveedor_adjudicado` (free-text name, inconsistently spelled). |
| **Trap** | Concentration is only meaningful alongside entity size. A tiny entity with one supplier is normal. |
| **v2** | Herfindahl index instead of top-1 share. Not v1. |

#### Q3 — End-of-year spending rush

*How much of the annual budget is committed in the final weeks?*

| | |
|---|---|
| **Metric** | Share of annual contracted value signed in November–December |
| **Columns** | `fecha_de_firma`, `valor_del_contrato`, `nombre_entidad` |
| **Endpoint** | `GET /api/seasonality?year=&entity=` |
| **Note** | The Colombian fiscal year is the calendar year, so no offset needed. |
| **Trap** | January is also inflated (contracts starting the new year). Compare against a monthly baseline, not a flat 1/12. |

#### Q4 — Contracted value vs. amount actually paid

*Which entities systematically under-execute their contracts?*

| | |
|---|---|
| **Metric** | Execution rate = `valor_pagado / valor_del_contrato` |
| **Columns** | `valor_del_contrato`, `valor_pagado`, `estado_contrato`, `nit_entidad` |
| **Endpoint** | `GET /api/entities/execution-rate` |
| **Trap** | Only meaningful for **finished** contracts — filter to `Cerrado` / `terminado`. An in-progress contract legitimately shows low payment. |
| **Trap** | These money columns have real quality problems (zeros, blanks). Exclude `valor_del_contrato = 0` before dividing, and report how many rows were excluded. |

---

#### Model shape this implies

| Model | Grain | Notes |
|---|---|---|
| `fct_contratos` | one row per contract | deduplicated on `id_contrato`; partitioned monthly on `fecha_de_firma`; clustered `departamento, tipo_de_contrato, nombre_entidad` |
| `dim_entidad` | one row per entity (~6,425) | name, NIT, department, sector, order, branch |
| `dim_proveedor` | one row per supplier | keyed on `documento_proveedor` |
| `agg_entidad_modalidad` | entity × year × modality | pre-aggregated so the API never scans the fact table |

The aggregate table matters for cost: the dashboard hits BigQuery on every page load, and
letting it scan `fct_contratos` directly is how a free-tier project starts producing a bill.

---

#### Deliberately out of scope for v1

- Network analysis of entity–supplier relationships
- Any contract-level "risk score" (defensible scoring needs domain expertise we don't have)
- Text analysis of `objeto_del_contrato`
- Cross-referencing against sanctions or debarment lists

Each is genuinely interesting. Each is also a month of work that stops the project shipping.

### Topics to explain when we reach them

- **Airflow from scratch** — DAGs, operators, scheduler, executors (never used it)
- **SQL window functions and CTEs** — needed for deduplication and the mart models

**Done:** schema pulled, dataset profiled, extraction strategy decided, repo structure designed,
Terraform state backend live and initialized.

**Build order — do these one at a time:**

```
1. terraform/        Cloud Storage bucket, BigQuery datasets, service account.  ~30 min.
2. src/secop_elt/    Extraction → Storage → BigQuery raw. Run it by hand.
3. Full backfill     ~250 requests. Verify counts against the API.
4. dbt/              Cleaning + tests built from the profiling above.
5. airflow/          Wrap steps 2 and 4. ← concepts get explained from scratch here.
6. dashboard/        Last. It's the demo, not the engineering.
```

**One check still outstanding.** Keyset pagination skips rows where the ID is empty, silently.
We never verified there aren't any:

```bash
curl -sH "$T" --get "$B" --data-urlencode '$select=count(id_contrato) as non_null'
```

If it returns 5,869,822 → clear. If lower → keyset needs an extra sweep per window.

---

## 8. Command log — every command we ran and why

### 8.0 Shell setup

These two variables are used by every query below. **They disappear when you close the terminal** —
re-export them at the start of each session.

```bash
export SOCRATA_APP_TOKEN=$(grep SOCRATA_APP_TOKEN .env | cut -d= -f2)
export T="X-App-Token: $SOCRATA_APP_TOKEN"
export B="https://www.datos.gov.co/resource/jbjy-vk9h.json"
echo "token length: ${#SOCRATA_APP_TOKEN}"   # if this prints 0, nothing below will work
```

If you see `curl: option : blank argument where content is expected`, it means `$T` is empty —
the `-H` flag got a blank header. Re-run the exports.

### 8.1 Project setup

```bash
mv "ELT Pipeline - SECOP II Colombia" secop2-elt
```
Renamed the folder. Spaces in a path break Docker volume mounts, Airflow's config paths, and any
shell script that doesn't quote perfectly. The readable name lives in the README instead.

```bash
uv init --name secop2-elt --python 3.12
uv add requests
```
Created the Python project pinned to 3.12 (Airflow and dbt both support it cleanly; 3.13+ has
patchier library support). `uv add` records the dependency in `pyproject.toml` *and* pins the
exact resolved versions in `uv.lock` — unlike `pip freeze`, which mixes what you asked for with
everything that came along for the ride.

```bash
mkdir -p src/secop_elt tests contracts \
  dbt/models/{staging,intermediate,marts} \
  airflow/{dags,include} terraform/envs \
  dashboard/{api,web} .github/workflows
git mv introspect_socrata.py profile_watermark.py scripts/
```
Built the repo skeleton and moved the exploration scripts into `scripts/` — they're throwaway
profiling tools, not pipeline code, and mixing the two is something reviewers notice.

### 8.2 How to read these queries (SoQL primer)

The API uses **SoQL** — SQL-like parameters passed in the URL. Every one starts with `$`:

| Parameter | Means | SQL equivalent |
|---|---|---|
| `$select` | which columns / aggregations to return | `SELECT` |
| `$where` | filter rows | `WHERE` |
| `$order` | sort order | `ORDER BY` |
| `$limit` | max rows per response (ceiling: 50,000) | `LIMIT` |
| `$offset` | skip N rows | `OFFSET` |
| `$group` | group for aggregation | `GROUP BY` |
| `$having` | filter *after* grouping | `HAVING` |

Two mechanical notes:

- `--data-urlencode` is required because `$`, spaces and quotes must be URL-escaped. Using
  `?param=value` directly breaks on anything with a space.
- The `$` must be inside **single quotes**, or your shell tries to expand it as a variable.

The whole point of these queries is that the aggregation happens **on Socrata's servers**. We
never download 5.87M rows to count them — we ask the server for the answer. That's why each of
these returns in seconds.

### 8.3 Schema discovery

```bash
uv run scripts/introspect_socrata.py --resource jbjy-vk9h
```
Hit three different metadata endpoints and merged them into one table.
**Why three:** the metadata endpoint declares what columns *should* exist; the data endpoint shows
what the API *actually* returns. They disagree, and the disagreement is information.

**Found:** 85 columns — 58 text, 19 number, 7 date, 1 URL. Three date columns declared in metadata
never appear in the data at all. The API's built-in profiling stats (`cachedContents`) came back
**completely empty**, which is why we had to run everything in 8.4 by hand.

### 8.4 Profiling — buying the stats the API wouldn't give us

```bash
uv run scripts/profile_watermark.py --resource jbjy-vk9h
```
Ran ~20 aggregate queries. The important ones, written out:

```bash
# Total row count
curl -sH "$T" --get "$B" --data-urlencode '$select=count(1) as n'
```
→ **5,869,822**. Sets the scale of everything: storage estimate, page count, cost.

```bash
# Health of each date column
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=count(fecha_de_firma) as non_null,
                            min(fecha_de_firma) as min_v,
                            max(fecha_de_firma) as max_v'
```
`count(column)` counts only **non-empty** values, so comparing it to the total tells you the
empty rate. `min`/`max` tell you whether the column is still being used and whether it contains
garbage.
→ `fecha_de_firma`: 5,448,539 filled (7.2% empty), range 2015→2026, clean.
→ `ultima_actualizacion`: 3,406,185 filled (**42% empty**).
→ Four other date columns: ranges including **year 19** and **year 8201** — data entry typos that
would make BigQuery *reject* the table if we partitioned on them.

```bash
# Does the platform track row changes for us?
curl -sH "$T" --get "$B" --data-urlencode '$select=min(:updated_at) as min_v, max(:updated_at) as max_v'
```
Columns starting with `:` are Socrata's own internal fields, not the publisher's.
→ **min == max == `2026-07-24T08:28:05.805Z`**. Every one of 5.87M rows has the identical
timestamp. This is the single most important finding in the project: the publisher **wipes and
re-uploads the entire dataset daily**, so there is no change tracking available at any price.
Also told us the refresh time (~03:28 Bogotá), which sets our schedule.

```bash
# Is the contract ID actually unique?
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=id_contrato, count(1) as n' \
  --data-urlencode '$group=id_contrato' \
  --data-urlencode '$having=count(1) > 1' \
  --data-urlencode '$limit=5'
```
Group by the ID, then keep only groups with more than one row — anything returned is a duplicate.
→ Duplicates exist. Which triggered the follow-up in 8.5.

```bash
# Are the "last updated" values real, or an artifact?
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=date_trunc_y(ultima_actualizacion) as bucket, count(1) as n' \
  --data-urlencode '$group=date_trunc_y(ultima_actualizacion)' \
  --data-urlencode '$order=bucket'
```
`date_trunc_y` rounds each date down to its year, giving a yearly histogram.
**Why it matters:** if every row landed in one bucket, the column would just be a copy of the
upload date and useless. → Values spread properly across 2016–2026, so where the column exists
it's a genuine per-row modification time.

```bash
# How many distinct values in the columns we might sort the table by?
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=estado_contrato as v, count(1) as n' \
  --data-urlencode '$group=estado_contrato' \
  --data-urlencode '$order=n DESC' --data-urlencode '$limit=25'
```
→ Gave us the full list of valid values per category — which becomes our automated tests for
free — and exposed the inconsistent capitalization (`terminado` next to `Cerrado`) and the
`Corporación Autónoma` value appearing in two different columns.

### 8.5 Follow-up investigation

```bash
# WHY does this ID appear twice? Pull both rows and compare.
curl -sH "$T" "$B?id_contrato=CO1.PCCNTR.3998154" | python3 -m json.tool
```
Filtering by a plain column name (no `$`) is shorthand for `$where=column='value'`.
→ Both rows **byte-for-byte identical** across all 84 fields. Not two versions of a contract —
accidental double-entry. That single query decided the whole deduplication strategy: keep the
first, lose nothing.

```bash
# How many rows can no watermark ever reach?
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=count(1) as n' \
  --data-urlencode '$where=ultima_actualizacion IS NULL AND fecha_de_firma IS NULL'
```
→ **421,283**. Matching that against the status counts showed they're drafts and cancellations —
unsigned contracts, correctly excluded rather than lost.

```bash
# How bad is the duplication overall?
curl -sH "$T" --get "$B" --data-urlencode '$select=count(distinct id_contrato) as n'
```
→ 5,869,513 distinct vs 5,869,822 total = **309 duplicates (0.005%)**. Negligible.

```bash
# True distinct counts for the columns we'll sort the table by
curl -sH "$T" --get "$B" \
  --data-urlencode '$select=count(distinct departamento) as dep,
                            count(distinct sector) as sec,
                            count(distinct nombre_entidad) as ent'
```
→ departments **34**, sectors **26**, entities **6,425**. Needed because the earlier query capped
at 25 rows. These numbers decided the clustering columns.

### 8.6 Pagination tests — proving we can download it safely

```bash
# Can we sort by the internal row ID?
curl -sH "$T" --get "$B" --data-urlencode '$select=:id,id_contrato' \
  --data-urlencode '$order=:id' --data-urlencode '$limit=3'
```
→ Accepted. (The result initially looked suspicious — identical to an unsorted query — but the
next test proved sorting genuinely works. `:id` happens to sort by insertion order.)

```bash
# What's the real maximum page size?
curl -sH "$T" --get "$B" --data-urlencode '$select=id_contrato' \
  --data-urlencode '$order=:id' --data-urlencode '$limit=50000' \
  | python3 -c "import json,sys;print(len(json.load(sys.stdin)))"
```
→ **50,000**. That's the hard ceiling. We'll use 25,000 in production because this test selected
one column; real pages carry 85 columns (~45 MB each).

```bash
# Does a filtered query stay fast when we skip deep into it?
time curl -sH "$T" --get "$B" \
  --data-urlencode "\$where=fecha_de_firma >= '2025-01-01' AND fecha_de_firma < '2025-02-01'" \
  --data-urlencode '$order=:id' --data-urlencode '$limit=5' --data-urlencode '$offset=50000'
```
→ ~6 seconds. Confirms the month-window approach keeps things responsive.
Note the `\$` — inside **double** quotes the `$` must be escaped or the shell eats it.

```bash
# THE SAFETY TEST: does page 2 continue exactly where page 1 stopped?
curl -sH "$T" --get "$B" --data-urlencode '$select=id_contrato' \
  --data-urlencode '$order=:id' --data-urlencode '$limit=10' --data-urlencode '$offset=0' \
  | python3 -c "import json,sys;print([r['id_contrato'] for r in json.load(sys.stdin)][5:])"

curl -sH "$T" --get "$B" --data-urlencode '$select=id_contrato' \
  --data-urlencode '$order=:id' --data-urlencode '$limit=10' --data-urlencode '$offset=5' \
  | python3 -c "import json,sys;print([r['id_contrato'] for r in json.load(sys.stdin)][:5])"
```
Take rows 6–10 of one request and rows 1–5 of an overlapping request. **They must be identical.**
If they're not, the server is reordering rows between requests, and paginating would silently
duplicate some records and skip others — with row counts that still look plausible.
→ **Identical.** Pagination is safe.

```bash
# Does $order actually do anything, or is it silently ignored?
curl -sH "$T" --get "$B" --data-urlencode '$select=id_contrato' \
  --data-urlencode '$order=id_contrato ASC' --data-urlencode '$limit=3'
curl -sH "$T" --get "$B" --data-urlencode '$select=id_contrato' \
  --data-urlencode '$order=id_contrato DESC' --data-urlencode '$limit=3'
```
Ascending and descending **must** return different rows. If they matched, `$order` would be
decorative and our whole pagination design would be unsound.
→ Different (`1000001, 1000002, 100001` vs `999904, 999903, 999902`). Sorting is real.
Side note: `1000001, 1000002, 100001` is **alphabetical, not numerical** — the ID is a text
column. That's fine and consistent, but never "fix" it by converting to a number.

### 8.7 Still outstanding

```bash
curl -sH "$T" --get "$B" --data-urlencode '$select=count(id_contrato) as non_null'
```
Keyset pagination works by asking for rows *after* a given ID — and a filter like
`id_contrato > 'x'` **silently skips rows where the ID is empty**. If any exist, they'd never be
downloaded and we'd never get an error.
→ Expecting **5,869,822**. If it's lower, keyset needs an extra pass per window to catch them.

### 8.8 Terraform setup

```bash
curl -sH "$T" --get "$B" --data-urlencode '$select=count(1) as total, count(id_contrato) as non_null'
```
→ `total = 5,875,046`, `non_null = 5,875,046`. **Zero empty IDs**, so keyset pagination is safe.
Both counts had to come from the *same* query — the dataset grows daily, so comparing today's
non-null count against a total measured on an earlier day proves nothing.

```bash
gcloud auth login
gcloud config set project secop2-project
gcloud billing projects describe secop2-project
```
Confirmed billing is enabled *before* provisioning. A project without active billing fails
halfway through `terraform apply` and leaves a confusing half-built state.

```bash
gcloud storage buckets create "gs://${PROJECT_ID}-tfstate" \
  --location="$REGION" --uniform-bucket-level-access
gcloud storage buckets update "gs://${PROJECT_ID}-tfstate" --versioning
gcloud storage buckets describe "gs://${PROJECT_ID}-tfstate" --format="value(versioning_enabled)"
```
Created the bucket that stores Terraform's state file, **by hand and not in Terraform** —
Terraform cannot store the record of a bucket inside the bucket it hasn't created yet.

- `--uniform-bucket-level-access` turns off legacy per-object permissions: one permission model instead of two overlapping ones.
- `--versioning` keeps old copies of the state file so a corrupted state can be rolled back. This is the one place versioning genuinely earns its cost.
- The describe field is `versioning_enabled`, **not** `versioning.enabled` — the wrong path returns blank rather than an error.

```bash
gcloud auth application-default login
```
Credentials for Terraform itself. **No service account JSON key anywhere.** A downloaded key is
a permanent credential sitting on disk and is one of the most common ways GCP projects get
compromised. We use short-lived tokens plus impersonation instead.

```bash
terraform init
```
Reads the `terraform {}` block, downloads the `google` provider (v6.50.0), connects to the GCS
backend, and writes `.terraform.lock.hcl`.

- `.terraform/` — the downloaded provider binary, hundreds of MB. **Gitignored**, regenerable.
- `.terraform.lock.hcl` — exact provider version plus checksums. **Committed.** This is `uv.lock` for Terraform.
- `version = "~> 6.0"` in the config means "any 6.x, never 7.x" — the pessimistic constraint operator. A major provider bump can rename arguments and break the config.

```bash
gcloud storage ls "gs://secop2-project-tfstate/secop2-elt/dev/"
# ERROR: One or more URLs matched no objects
```
**Expected.** No state file exists until the first successful `apply`.

---

## 9. Glossary

| Term | Plain meaning |
|---|---|
| **Backfill** | The one-time initial download of all history |
| **Incremental load** | The daily job that only fetches what's new or changed |
| **Watermark** | The bookmark: timestamp of the last thing successfully downloaded |
| **Idempotent** | Running it twice gives the same result as running it once |
| **CDC** | Change data capture — when a source tells you what changed. This one doesn't |
| **Partition** | Physically splitting a table by date so queries read less |
| **Clustering** | Sorting data inside each partition so queries skip more |
| **NDJSON** | One JSON object per line. Handles line breaks inside values; CSV doesn't |
| **Full replace** | Source wipes and re-uploads everything. Makes change detection impossible |
| **Late-arriving data** | Records that show up after the date they logically belong to |
| **Lookback window** | Re-checking the last N days on every run to catch late arrivals |
| **Cardinality** | How many distinct values a column has |
| **Fingerprint** | A value that tells you which snapshot of the source you read |