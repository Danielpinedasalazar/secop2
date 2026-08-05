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
- **SQL window functions and CTEs.** Comfortable with SQL generally, not with these. Needed for deduplication and the mart models. *(Covered once in section 9; extend as new patterns appear in the marts.)*

### Tone

Direct and critical. Flag bad practices explicitly, including Claude's own earlier advice when
it turns out to be wrong (see section 5 — this has now happened twenty-one times and the
corrections are part of the value). Push back on scope creep. Do not validate a choice just
because I made it.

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

**Phase: Terraform COMPLETE. Extractor COMPLETE. Staging COMPLETE and closed.
Marts COMPLETE — five models, all four dashboard questions served.
Next: Airflow (explain from scratch), then FastAPI + Next.js.**

Full `dbt build` from clean: **PASS=49, WARN=1, ERROR=0** (6 models + 44 data tests),
**88.20 s**, ~8.0 GiB scanned. The single warning is the intentional 414-row overpayment
test on `fct_contratos`.

| Model | Rows | Build bytes | Serves |
|---|---|---|---|
| `stg_contratos` | 5,457,149 | 4.8 GiB | — |
| `dim_entidad` | 5,598 | 659.8 MiB | joins |
| `dim_proveedor` | 1,201,630 | 315.2 MiB | joins |
| `fct_contratos` | 5,457,149 | 1.3 GiB | **Q2** (live drill-down) |
| `agg_entidad_modalidad` | 55,400 | 536.4 MiB | **Q1, Q3** |
| `agg_entidad_ejecucion` | **3,490** | 400.7 MiB | **Q4** |
 
Add to the "Settled in section 10D" list:
 
- **Q4 has its own aggregate at entity grain** — `agg_entidad_ejecucion`. It cannot share
  `agg_entidad_modalidad` because it needs `valor_pagado` and a **median**, and medians do
  not roll up. See section 10E.

Live in GCP: state backend, data lake bucket, 4 BigQuery datasets, 3 service accounts with
least-privilege IAM, Artifact Registry, Secret Manager container with the Socrata token loaded.
See section 7 for what each piece is and why.

`secop_raw.contratos` holds **5,457,450 rows** — the complete signed-contract history,
reconciled against the API with **zero drift**. See section 8.

`secop_staging.stg_contratos` holds **5,457,149 rows** — typed, cleaned, deduplicated, with the
entity key normalised to 9 digits. `dbt build` from a clean state: **PASS=16, WARN=0, ERROR=0**
(1 model + 15 data tests), 4.8 GiB scanned, 25.15 s wall. See section 9.

**Read section 10D before touching anything downstream of the marts.** It records how the
fact table and the aggregate were built, and it corrects a headline statistic that was wrong
in this file from the start — direct contracting is **78.3%**, not the 76.2% previously
published here.

Settled in section 10D, do not relitigate:

- **Surrogate key logic lives in macros**, not inline SQL — `macros/surrogate_keys.sql`.
- **`fct_contratos` is a full rebuild.** Incremental measured at 1.3 GiB (~4% of the monthly
  free tier at daily cadence) and rejected.
- **Direct contracting is split across two source labels.** `modalidad_grupo` buckets the 16
  raw labels into 7 groups.
- **One aggregate cannot serve all four questions.** Q2 stays live against the fact table; Q4
  needs its own aggregate because medians do not roll up.

Settled in sections 10 and 10B, do not relitigate:

- `dim_entidad` grain is **`(nit_entidad, nombre_entidad)`**, not one row per NIT.
- `nit_entidad` is **truncated to 9 digits in staging** (check-digit normalisation). Done.
- **Q4 is respecified** as two published metrics (reporting coverage + execution rate) scoped
  to 2022+, because the naive execution-rate ranking measures reporting discipline rather than
  execution.
- `dim_proveedor` grain is **one row per `documento_proveedor`** — the opposite answer from
  `dim_entidad`, and the data said so, not the analogy.
- **Supplier IDs are NOT truncated.** Length 10 is 97.5% *cédulas*, so position-based truncation
  would merge different people. The `nit_entidad` fix does not transfer.
- Placeholder supplier IDs are **nulled in staging** and get an **unknown member** in
  `dim_proveedor`.

**Staging is closed.** Three cleaning rules landed and were each verified against a prediction
made before running: the NIT truncation (4,888 → 4,759 distinct keys, exactly the 129 predicted
merges), the supplier sentinel nulling (15,385 rows), and everything from the original build.
`dbt build` is green at **PASS=16**.

Next: Airflow (**explain from scratch**), then FastAPI + Next.js.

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
- Can I build a metric on this column at all? → depends on whether its nulls and zeros are
  facts or artefacts. **This one nearly cost us Q4 — see section 10.**

Every one of those is *irreversible or expensive to change later.* Organizing a BigQuery table
the wrong way means recreating it and reloading 5.87 million rows.

So: **profile before you build.** We spent four rounds of shell commands answering these
questions before writing a single line of pipeline code, and then eight more BigQuery queries
before writing a single line of mart SQL. That sequence — check first, then build — is itself
the thing worth showing an interviewer.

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

### Reporting behaviour vs. the thing being reported

This concept was forced on us by section 10 and is worth stating on its own, because it is the
single most transferable lesson in the project.

A column can be *populated* without being *meaningful*. When a value is entered by thousands of
independent organisations with no enforced validation, the column measures two things at once:
the underlying fact, and each organisation's diligence in recording it. If the second dominates,
any metric you build on the column is really a metric about paperwork.

The test for which one you have is **dispersion across the reporting units**. If the missing
rate is roughly constant across entities, it is probably a property of the world. If entities
cluster at 0% and 100%, it is a property of the entities. `valor_pagado` in this dataset has a
standard deviation of 0.373 on a 0–1 scale across 1,612 entities — it is overwhelmingly the
second, and Q4 had to be redesigned around that fact rather than filtered until it looked clean.

---

## 3. What we actually found out about this dataset

Everything below came from commands that were actually run, not from assumptions. Findings from
the pre-mart round are in section 10; this section holds the source-level profile.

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

**Amendment from section 10:** "unsigned state" and "no signature date" are *nearly* the same
set, not exactly the same set. **713 rows** in `stg_contratos` carry a `fecha_de_firma` while
sitting in a pre-signature or terminal-cancelled state — 438 `Borrador`, 110 `Enviado
Proveedor`, 85 `En aprobación`, 80 `Cancelado`. They survive the staging filter because that
filter is on the date, not the status. All four groups are ~100% zero on `valor_pagado`, which
is consistent with them never having been executed. They are harmless at 0.013% of the table
but they must be filtered by **status** in any mart that treats a row as a real awarded
contract — filtering by signature date alone will silently include them.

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

### `nit_entidad` carries the check digit inconsistently

*Found in section 10. It is listed here because it is a source-data property, not a mart problem.*

The Colombian NIT is a 9-digit identifier plus a **DV** (*dígito de verificación*), a modulo-11
check digit. SECOP II lets the publishing entity type the field freely, so some entities enter
`899999034` and some enter `8999990341` — the same organisation under two different keys.

```
distinct nit_entidad in staging                       4,888
of which 10 characters long                             503
   ...whose 9-char prefix also exists as its own NIT    129   ← genuine fragmentation
   ...whose 10th char validates as the modulo-11 DV     488   ← 97% confirmation
contracts sitting on a 10-char NIT                  456,014   ← 8.4% of the table
```

488/503 validating against the checksum is what turns this from a guess into a demonstrated
fact. The 15 that do not validate are mistyped check digits, not different entities — the
9-digit prefix is still the real NIT.

**Consequence:** `SUBSTR(nit_entidad, 1, 9)` is the canonical key. This is safe by construction:
truncation can only merge two NITs that share all nine leading digits, which means they *are*
the same NIT. It cannot invent a collision.

**The full length distribution**, which we only ran because a test predicate depended on it:

| length | distinct NITs | contracts | non-numeric values |
|---|---|---|---|
| 7 | 2 | 51 | 0 |
| 8 | 4 | 1,817 | 0 |
| **9** | **4,379** | **4,999,267** | 0 |
| 10 | 503 | 456,014 | 0 |

Two things fall out. **Zero non-numeric values at any length** — no whitespace, no dashes, no
letters anywhere in 4,888 distinct values — so `substr` is safe on every row and no cleaning
step is needed before it. And **six NITs are shorter than 9 characters**, which matters because
`substr(x, 1, 9)` does not pad: a 7-character value stays 7 characters.

Those six were tested for the obvious explanation. `nit_entidad` is typed as a *number* at
source, so a NIT of `008123456` would arrive as `8123456` — leading-zero loss would produce
exactly this symptom. Testing it is the same twin-check used on the DV:

```
7180873  → 007180873   twin exists? false
4653184  → 004653184   twin exists? false
40330032 → 040330032   twin exists? false
80864049 → 080864049   twin exists? false
52655227 → 052655227   twin exists? false
89999969 → 089999969   twin exists? false
```

**Zero of six.** Padding consolidates nothing, so there is no evidence any of them lost a
leading zero, and inventing digits to make a key look tidy is not defensible. Four of them
(`40330032`, `80864049`, `52655227`, `89999969`) have the shape of Colombian *cédulas de
ciudadanía* rather than NITs — the `52…` and `80…` ranges are Bogotá-issued personal IDs — so the
likely story is a few natural persons typed into the entity field. `89999969` looks like
`899999069` (ICA) with a digit dropped, but padding does not recover it. **Left as-is,
documented, 1,868 contracts = 0.034% of the table.**

### One NIT, many contracting units

*Also from section 10, and the finding that reversed a decision already written in this file.*

`nombre_entidad` varies within a single NIT far more than "dirty data" would explain:

| NIT | Name variants | Contracts | What the variants actually are |
|---|---|---|---|
| `899999034` | **82** | 293,726 | SENA — every regional training centre in the country |
| `899999061` | 34 | 178,404 | Bogotá — each *alcaldía local* and district secretariat |
| `899999239` | 32 | 115,558 | ICBF — one per departmental regional office |
| `899999067` | 32 | 6,873 | Contraloría — one per departmental *gerencia* |
| `890399011` | 28 | 204,177 | Cali — council, DAGMA, planning, internal control |

These are **not** casing or whitespace variants. Normalising case, trimming, and stripping
punctuation collapsed **exactly zero** pairs (5,598 → 5,598). They are distinct budget-holding
contracting units that happen to share a legal person.

The reverse direction is small and manageable: only **28** `nombre_entidad` values appear under
more than one NIT.

### `documento_proveedor` mixes four kinds of ID, and hides its gaps in sentinels

*From the section 10B profiling. Source-level property, so it belongs here.*

1,201,660 distinct supplier IDs across 5,457,149 contracts. **Zero nulls and zero empty
strings** — which, for the third time in this dataset, means nothing.

**The sentinels.** 31 distinct placeholder values cover **15,385 contracts**:

| value | contracts | distinct supplier names behind it |
|---|---|---|
| `No Definido` | 14,915 | **13,693** |
| `000000000` | 138 | 76 |
| `0` | 79 | 53 |
| `0000000000` | 32 | 27 |
| `1` | 28 | 26 |
| …plus `N/A`, `NA`, `n/a`, `N/a`, `N.A.`, `X`, `x`, `.`, `NIT`, `AAAAA`, `999999999`, `900000000`, and zero-runs of every length from `00` to 23 zeros | | |

`No Definido` alone is 13,693 different suppliers wearing one key. Case variants matter — a
plain `IN` list without `UPPER(TRIM(...))` misses half of them.

**The length distribution, and why it does NOT behave like `nit_entidad`:**

| len | distinct IDs | contracts |
|---|---|---|
| 7 | 41,812 | 189,245 |
| **8** | **439,123** | **2,086,714** |
| 9 | 93,272 | 744,005 |
| **10** | **623,135** | **2,409,102** |
| 11+ | ~2,500 | ~21,000 |

Crossed against `tipo_doc_proveedor` — a column already in staging that we had not looked at —
the ambiguity disappears:

| tipo | len 8 | len 9 | len 10 |
|---|---|---|---|
| **Cédula de Ciudadanía** | 434,975 | 2,896 | **607,309** |
| **NIT** | 3,665 | **89,080** | 14,966 |
| Cédula de Extranjería | 260 | 44 | 436 |

- **Length 9 → 95.5% NIT** (companies)
- **Length 10 → 97.5% cédula** (natural persons)
- **Length 8 → 99.1% cédula**

**This kills truncation.** For `nit_entidad`, every 10-character value was a company NIT, so
`substr(x,1,9)` could only merge values that were already the same entity — safe *by
construction*. Here, 607,309 length-10 values are people. Cédula `1010203040` and cédula
`1010203049` are two different human beings; truncating both yields `101020304` and merges them.
The collision that was impossible for entities is **guaranteed** here.

It is worse still inside `tipo = 'NIT'`. A company NIT is 9 digits + DV. A **natural person's**
NIT is *their cédula* + DV, so 8 or 10 digits + DV. There is no fixed base length even within
that group, so position-based truncation is unsafe there too.

**Formatting noise:** ~3,975 IDs (0.33%) are non-numeric — `1.038.139.025`, `9399800.`,
`87069499-5`, plus emails, full names, `CONSORCIO …`, Brazilian CNPJs (`24.503.326/0001-08`),
US EINs (`EIN 45-2774690`), and free text like `DOCUMENTO DE CONSTITUCIÓN - UNIÓN TEMPORAL`.
Note on the hyphenated ones: a *cédula* is digits only and never contains a hyphen. What carries
the hyphen is a **natural person's NIT**, which is their cédula plus a check digit — so
`87069499-5` means cédula `87069499`, and the part before the hyphen is the real identifier.
Left as-is in v1; documented rather than parsed.

**Name variance is the opposite of the entity story:**

| name variants per ID | supplier IDs | contracts |
|---|---|---|
| **1** | **1,199,494 (99.82%)** | **5,387,538 (98.7%)** |
| 2–3 | 2,095 | 43,149 |
| 4–10 | 51 | 6,319 |
| 11+ | 20 | 20,143 |

Almost every supplier has exactly one name. The 20 worst offenders are almost all sentinels
(`No Definido`, `000000000`, `0`) plus a handful of real cases: insurers appearing both alone
and inside *uniones temporales* (`860524654` — Aseguradora Solidaria, 12 names), and government
entities acting as suppliers to each other (`899999061` Bogotá, 34 names — the same
contracting-unit story as the entity side, seen from the other direction).

**8,907 names appear under more than one ID.** For entities, 28 was a red flag. Here it is
expected and benign: two different people can both be named `JUAN PÉREZ`, with different
cédulas. Same statistic, opposite meaning.

### `valor_pagado` is populated but not trustworthy

*Full working in section 10. Summary here because it is a property of the source.*

- **Zero nulls, but 2,655,289 zeros (48.7%).** The source encodes "nothing recorded" as `0`.
  Zero nulls is not coverage; it is a coding convention hiding the gap.
- Among **finished** contracts (`Cerrado` + `Terminado`, 2,435,361 rows) the ratio
  `valor_pagado / valor_del_contrato` is bimodal to an implausible degree: **37.0% at exactly
  zero, 50.2% at exactly 1.0**, and only 12.7% anywhere in between.
- The zeros are **entity-behavioural, not contract-level**: across 1,612 entities with ≥50
  finished contracts, mean zero-rate 0.350 with **stddev 0.373**; 538 entities report almost
  always and 230 almost never.
- Coverage improves monotonically with SECOP II adoption — 95.3% zero in 2016 down to 27.4% in
  2025 — so the column is usable in the recent window and not before.
- Negative values: **0**. Overpayments above the contracted value: 3,441 rows (0.14%), of which
  414 exceed 1.5×.

### Other traps we spotted early

- **`urlproceso` is a nested object**, not a plain string: `{"url": "https://..."}`.
- **One address field contains line breaks inside the value.** This decided our file format:
  **JSON, not CSV.** CSV would have produced corrupted rows that we'd have discovered weeks later.
- **`nit_entidad` is stored as a number.** It's an identifier, not a quantity — leading zeros get
  destroyed. Convert to text during cleaning. *(And then normalise the check digit — see above.)*
- **Dates have no timezone** (`2022-11-01T00:00:00.000`). Load as `DATETIME`, not `TIMESTAMP`.
  `TIMESTAMP` forces a UTC assumption that isn't in the source and causes silent one-day shifts.
- **How many distinct values:** departments 34, sectors 26, entity *names* 6,425 at source /
  5,563 in staging. These numbers decided the clustering choice.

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
| **Clustered on** `departamento, tipo_de_contrato, nombre_entidad` | Most-filtered first; entity name has ~5,563 values which makes drill-downs cheap |
| **Not clustered on** `origen_de_los_recursos` | Only 2 distinct values — skips nothing |

### Architecture

| Decision | Why |
|---|---|
| **Airflow runs Docker images, holds no pipeline code** | Airflow and dbt have genuinely incompatible dependencies. Merging them is the anti-pattern reviewers look for |
| **Four separate dependency files** (extraction / dbt / Airflow / dashboard) | Makes the isolation visible in the repo |
| **`src/` layout** | A flat layout lets tests pass locally and fail in the container |
| **Build Airflow fifth, not first** | Orchestrating a pipeline that doesn't work yet is how portfolio projects die |
| **Secrets in `.env` + Secret Manager from day one** | The Socrata token is harmless, but you're building the habit for the GCP key that isn't |

### dbt

| Decision | Why |
|---|---|
| **dbt gets its own venv and lockfile** | Airflow and dbt pin `pydantic`/`protobuf`/`jinja2` incompatibly. Building the boundary before it hurts makes the Dockerfiles trivial |
| **`profiles.yml` committed to the repo** | Impersonation means it holds no credentials — only an email and a project ID, both already public in Terraform |
| **`generate_schema_name` overridden** | dbt's default concatenates custom schema onto target schema → `secop_staging_secop_marts`. Our datasets are Terraform-provisioned with per-dataset IAM |
| **`maximum_bytes_billed = 20 GiB`** | Hard per-query ceiling. BigQuery aborts a runaway rather than billing for it. Default is unlimited |
| **`stg_contratos` is a table, not a view** | A view re-runs its SQL on every select; four marts would scan 4×4.8 GiB |
| **Staging stays a full rebuild, not incremental** | MERGE on 5.5M rows costs more than the 4.8 GiB rebuild; `insert_overwrite` risks partial-partition replacement. Incremental goes in the marts *if the arithmetic supports it — see section 11* |
| **`accepted_values` tests at `severity: warn`** | A new ministry should not stop the pipeline — but you still want to know |
| **Test failures written to `secop_staging`** | dbt's default `dbt_test__audit` dataset needs project-level `datasets.create`, which `sa-secop-dbt` deliberately lacks |

### Modelling decisions settled by the section 10 profiling

| Decision | Why | Trade-off accepted |
|---|---|---|
| **`nit_entidad` normalised to 9 digits in staging**, not in the marts | 503 NITs / 456,014 contracts carry the DV concatenated; 488 validate against modulo 11. Fixing it once at the boundary means every downstream model, test and API filter agrees on one key | The raw form is no longer visible downstream. Mitigated by keeping `nit_entidad_raw` alongside it |
| **`dim_entidad` grain is `(nit_entidad_norm, nombre_entidad)`**, ~5,598 rows | The 82 SENA units and 34 Bogotá *alcaldías* are real budget-holding contracting units. Collapsing them to one row per NIT averages away exactly the between-unit variance Q1 and Q2 exist to expose | The dimension has no unique key on NIT alone. Acceptable because the fact joins on a surrogate key, and NIT-level rollups remain a `GROUP BY` |
| **Surrogate key** = hash of `(nit_entidad_norm, nombre_entidad)` | Gives the fact a single stable join column and keeps the composite grain out of every join condition | One extra column; requires the hash to be stable and documented |
| **Do not normalise `nombre_entidad` for deduplication** | Case/whitespace/punctuation normalisation collapsed 0 of 5,598 pairs. The variance is semantic, not typographic | Display names still need cosmetic cleanup (`*`, `**`, `COMPRADOR`, `- SITIO OFICIAL` suffixes) — done as a separate display column, never as the key |
| **`valor_pagado` zeros are NOT nulled in staging** | Unlike `valor_del_contrato = 0`, where zero is a meaningless denominator, `valor_pagado = 0` is a legitimate fact for an unexecuted contract. Nulling it destroys the distinction between "paid nothing" and "reported nothing" | The mart has to carry the filter instead, and must report the excluded count |
| **Q4 published as two metrics, scoped to `fecha_de_firma >= 2022`** | Zero-rate is entity-behavioural (stddev 0.373). A single execution-rate league table would rank reporting discipline while claiming to rank execution | Loses 2015–2021 for this question only. Documented, not hidden |
| **`Comodato` excluded from Q4 by definition** | A *comodato* is a gratuitous loan of an asset. Its 99.9% zero-payment rate is semantically correct, not missing data | One hard-coded exclusion with a comment explaining it |
| **`dim_proveedor` grain is one row per `documento_proveedor`** | 99.82% of supplier IDs carry exactly one name. The entity answer does not transfer: a SENA regional is a different office, a person's name spelled twice is one person | The 2,166 IDs with 2+ names keep an arbitrary display name. Acceptable at 1.2% of contracts; a `nombres_por_documento` count column makes it visible |
| **Supplier IDs are NOT truncated** | Length 10 is 97.5% *cédulas*. Truncating merges different people — a false collision that was impossible by construction for `nit_entidad` and is guaranteed here | Company NIT+DV variants stay split. Rare (14,966 length-10 NITs) and preferable to merging humans |
| **Sentinel supplier IDs nulled in staging, no `_raw` kept** | `nit_entidad_raw` was kept because truncation destroyed information. Here we replace a fake value with a real NULL — nothing analytically meaningful is lost, so an audit column would be noise | If a sentinel's *identity* ever matters, it has to be recovered from raw. Judged not worth a column |
| **`dim_proveedor` gets an unknown member** | A NULL foreign key is silently dropped by any inner join. A fixed "unknown supplier" row keeps `fct_contratos.proveedor_sk` non-null, keeps `relationships` tests clean, and makes the 15,385 missing contracts *visible on the dashboard* rather than quietly vanishing | Q2 must filter it out explicitly and report the excluded count |

### Scope — things we deliberately said no to

- **Historical state tracking (dbt snapshots).** Genuinely interesting — contract status moves
  `Borrador → En ejecución → Modificado → Cerrado`. Would eat two weeks. **v2 at the earliest.**
- **Parallel downloading.** Sequential finishes a full backfill in under an hour.
- **Automatic schema-change migration.** The pinned schema file plus a `git diff` is enough.
- **Entity hierarchy modelling** (parent NIT → child contracting unit as a real dimension with
  a self-join). Tempting now that we know the SENA has 82 units. The `unidades_por_nit` count
  column gives 90% of the value for 5% of the work. **v2.**
- **Fuzzy matching of `nombre_entidad` across NITs.** 28 names span multiple NITs. Not worth a
  matching algorithm; document it.

A finished pipeline with one documented limitation beats an unfinished one with an elegant
history model.

---

## 5. Things I got wrong, and the correction

Keeping these because the *pattern* matters more than the individual mistakes. This table is the
most useful thing in the file for an interview — it is the evidence that decisions here were
tested rather than assumed.

| I said | Reality |
|---|---|
| The API's built-in profiling stats would give us free data quality info | **Empty for all 85 columns.** We had to buy the profile with ~20 explicit queries |
| Everything would be stored as text | **Wrong, and good news** — dates and numbers are properly typed |
| `pip freeze > requirements.txt` | Bad practice. Corrected to uv with a real lockfile |
| The `$order=:id` test result looked suspicious | **It was fine.** Sorted by internal insertion order, which matched natural order. Worth testing anyway — the failure mode would have been silent |
| Set `content_encoding = "gzip"` on the GCS object | **Wrong.** That enables decompressive transcoding, so BigQuery can receive already-decompressed bytes while expecting to gunzip. Behaviour varies by client — the worst property a storage flag can have. BigQuery detects gzip from the file extension on its own |
| Wrote a backfill loop ending at `2027-01-01` | Set the watermark **five months in the future**, which would have made every future incremental run compute an empty window and skip silently. A watermark must reflect data loaded, not a range requested |
| `finish_run` logged `ctx and windows_done` | Truthy-and expression that printed the right number by accident. Would misreport during an incident |
| Set staging to `+materialized: view` in `dbt_project.yml` | Wrong for `stg_contratos`. A view re-runs its SQL on every select, so four marts reading it would scan 4×4.8 GiB instead of once. **Materialisation is a per-model cost decision, not a per-layer one** |
| Wrote tests with dbt's older `tests:` / top-level-`severity` syntax | Deprecated in dbt 1.12. Correct shape is `data_tests:` with parameters under `arguments:` and `severity` under `config:` |
| Estimated a full staging build would scan ~10 GB | **4.8 GiB.** I was quoting uncompressed JSON size; BigQuery's columnar storage compresses the payload |
| Predicted staging would remove 309 duplicate rows | **301.** Staging filters unsigned contracts *before* deduplicating, and 8 pairs lived among the drafts. The numbers reconcile — but only because we checked |
| **Recommended `dim_entidad` at one row per `nit_entidad`**, most common name variant | **Reverted.** The 82 name variants under the SENA's NIT are real regional contracting units, not dirty data. Collapsing them would have averaged away the exact between-unit variance Q1 and Q2 exist to measure, and the loss would have been invisible in every test that passed |
| Predicted that normalising case/whitespace/punctuation would collapse the name variance if it were noise | **Collapsed exactly zero pairs.** 5,598 → 5,598. A clean negative result: the hypothesis was cheap to test and decisively wrong |
| Argued `names > nits` ruled out check-digit fragmentation | **Wrong inference.** 503 NITs carry a concatenated DV. The fragmentation was real but masked by the much larger consolidation in the opposite direction. Two effects in one aggregate cancelled out and I read the net as evidence of absence |
| Labelled a query's output "the 15 DV failures" | It was the **374** ten-digit NITs with no nine-digit twin. The `NOT IN` clause tested a different thing than the sentence claimed. Caught on re-read; a mislabelled result is how a wrong conclusion enters a document and never leaves |
| Hypothesised `valor_pagado = 0` meant "contract still in progress" | **Refuted.** 34% of `Cerrado` and 43% of `Terminado` contracts are zero, and the rate varies by *entity* with stddev 0.373. It is reporting behaviour, not contract state |
| On first seeing `p50 = 1.000`, wrote that `valor_pagado` "is filled by copying `valor_del_contrato`" | **Premature.** Fixed-fee *prestación de servicios* contracts genuinely do close at exactly 100%, and they are 89% of finished contracts. I stated a conclusion one query before I had the evidence for it and had to walk it back in the next message. The breakdown by `tipo_de_contrato` was what actually settled it |
| Quoted `p50_rate = 0.275` as a summary statistic | **Meaningless.** With 48.7% of rows at zero, the 50th percentile lands inside the zero block. It describes where the percentile fell, not what a typical execution rate is |
| Left the "one check still outstanding" keyset block in section 11 | **Already answered** in 12.8 — `total = non_null = 5,875,046`, zero empty IDs. A stale open question in a handoff document is worse than none: the next reader either re-does the work or assumes the whole file is unreliable |
| Wrote the NIT test as `length(nit_entidad) = 9` in the pending-amendment table | **Would have failed on the first build.** Six NITs are 7–8 characters and `substr` does not pad. I had verified the 503 ten-character values in detail and never counted the other 4,385 — the same omission as Q-A, one layer down. Correct predicate is `between 7 and 9`. **A test written from a partial profile is a test that fails on data you already had access to** |
| Listed `tipo_doc_proveedor` in the staging model but never proposed profiling it | **It was the column that answered the whole question.** I wrote four supplier queries, then two more, and only afterwards noticed staging already extracted a field that labels every ID as *Cédula* / *NIT* / *Pasaporte*. Six queries of inference where one join would have done. **Profile the columns you already have before designing experiments to infer what they say** |
| Wrote that "a natural person's cédula plus a DV is written `87069499-5`", implying the hyphen belongs to the cédula | **Wrong, and Daniel caught it.** A *cédula* is digits only and never carries a hyphen. The hyphenated form is the person's **NIT**, which is cédula + check digit. The practical handling is identical — take the part before the hyphen — but the stated reason was wrong, and a correct action for a wrong reason does not survive the next edge case |

| Guessed a staging column name instead of reading the schema — wrote `modalidad_de_contratacion` | The column is `modalidad_contratacion`. Caught by a dry run. Cheap here, but the same class of error on a *value* rather than a *name* compiles fine and returns silently wrong results |
| Dry-ran a 12-column sketch to size `fct_contratos` and quoted 1.06 GiB | The model as built reads 18 columns and scans **1.3 GiB**. The decision did not change but the README figure would have been wrong. **Dry-run the query you are actually going to build** |
| Predicted `agg_entidad_modalidad` at ~200,000 rows | **~55,400** — 4× over. Estimated from 5,598 entities × 11 years × 7 groups with a sparsity haircut. Real dimension combinations are far sparser than the cross-product: most entities exist for a few years and use two or three modalities |
| Predicted the Q1 aggregate query would scan under 1.5 MB | **3.94 MB.** The table is unpartitioned, so the `WHERE` prunes nothing — BigQuery reads every row of the selected columns and filters afterwards. Confirmed by `totalBytesProcessedAccuracy: PRECISE` |
| Predicted `agg_entidad_ejecucion` would cover 4,000–5,000 entities | **3,490.** More units than expected have no finished, in-scope contract since 2022. The number matters because it is the published scope of Q4, not an internal detail |
| Predicted "a few hundred" entities with zero payment coverage, then called 825 "one in four contracting units" as the Q4 headline | **Overstated.** 587 of the 825 have fewer than 10 finished contracts. Reading a headline number without checking its denominator — one message after writing a document section about that exact failure. The defensible claim is the 116 units with 50+ contracts and zero coverage |
| Predicted mean coverage per entity ~0.65 | **0.557.** The 0.65 instinct came from the per-*contract* rate, which is 0.678. Two different averages of the same underlying data, differing by 12 points, because entity size is not uniform |
| Said the Q4 model would add 5 tests | **6.** The YAML defines six and I counted five. `dbt build` prints the test count on every run — a number I could have read instead of estimated |

Most of these are predictions made where a measurement was available. Every one was caught by
a check written before the number came back, which is the part worth showing an interviewer.

**The lesson across all of them:** verify against the actual system rather than trusting what
*should* be true — and be as suspicious of a result that confirms your expectation as one that
contradicts it. Four of the corrections above (the `names > nits` inference, the premature
`p50 = 1.000` conclusion, the mislabelled query, the quoted contaminated median) are not missing
data. They are **reasoning errors on data we already had.**

---

## 6. Known limitations to put in the README

Write these down honestly. Stating a limitation precisely reads as senior; pretending it doesn't
exist reads as junior.

1. **Updates to old contracts may be missed.** The source offers no change tracking. A contract
   signed in 2019 that gets a payment update today, with no last-updated value, is invisible to
   the daily job. Mitigated by a periodic full refresh.
2. **Unsigned contracts are excluded from incremental** (drafts, cancellations — 421,283 rows).
   Captured by the full refresh.
3. **Data freshness lag:** up to 24 hours, since the source refreshes typically daily at
   ~08:28 UTC (drifts ~25 minutes between days).
4. **309 exact duplicate rows** at source. Deduplicated by keeping the first; tracked by a test.
5. **Impossible dates** (year 19, year 8201) are nulled during cleaning; the count is reported.
6. **`nit_entidad` is normalised by truncating a concatenated check digit.** 503 of 4,888
   distinct NITs (456,014 contracts) carried the *dígito de verificación* appended; 488 of them
   validate against modulo 11, and 129 merge with an existing 9-digit key. The remaining 15 are
   mistyped check digits whose 9-digit prefix is still correct. Truncation cannot create a false
   merge — two NITs sharing nine leading digits are the same NIT.
7. **One NIT can cover many contracting units.** The SENA's single NIT covers 82 named regional
   units, Bogotá's covers 34. `dim_entidad` is therefore keyed on
   `(nit_entidad_norm, nombre_entidad)` and exposes `unidades_por_nit` so the hierarchy is
   visible. Roll-up to legal-person level is a `GROUP BY`, not a rebuild.
8. **28 entity names appear under more than one NIT.** Not resolved. Fuzzy identity resolution
   is out of scope for v1; the count is reported.
9. **`valor_pagado` is a reporting-coverage measure as much as a payment measure.** 48.7% of all
   rows and 34–43% of *finished* contracts record zero, with no null to distinguish "paid
   nothing" from "reported nothing." The zero-rate varies by entity with stddev 0.373 across
   1,612 entities. **Q4 therefore publishes reporting coverage alongside execution rate and never
   reports one without the other, and is scoped to contracts signed from 2022 onward**, where
   coverage stabilises above 70%.
10. **`Comodato` contracts are excluded from Q4.** A gratuitous asset loan legitimately has no
    payment; its 99.9% zero rate is correct data, not a gap.
11. **713 rows carry a signature date while in a pre-signature or cancelled status.** They pass
    the staging date filter. Marts that treat a row as an awarded contract must also filter on
    `estado_contrato`.
12. **Execution rate cannot separate genuine full execution from clerical close-out.** 50.2% of
    finished contracts report exactly 1.0, and the concentration is uniform across contract
    types including *Obra*, where partial settlement is the norm. Both mechanisms are present
    and are not distinguishable at row level.
13. **Six entity keys are 7–8 digits instead of 9** (1,868 contracts, 0.034%). Four have the
    shape of personal *cédulas*, suggesting natural persons entered in the entity field.
    Zero-padding was tested and merged none of them with an existing key, so they are left as
    published rather than padded into a guess.
14. **15,385 contracts (0.28%) have no usable supplier ID.** The source records placeholders —
    `No Definido`, all-zero runs, `N/A` and case variants — never NULL. `No Definido` alone
    covers 13,693 distinct supplier names. These are nulled in staging and routed to an
    "unknown supplier" row in `dim_proveedor` so the gap is visible on the dashboard instead of
    being dropped by an inner join. **Q2 excludes them and reports the excluded count.**
15. **Supplier IDs are not normalised.** ~3,975 (0.33%) carry punctuation, are emails, full
    names, foreign tax IDs (Brazilian CNPJ, US EIN) or free text. Parsing them reliably would
    need per-format rules and identity resolution; out of scope for v1. They remain distinct
    keys and appear as tiny one-contract suppliers.
16. **`fct_contratos` holds 132 monthly partitions across a 134-month span.** August and
    October 2015 contain no signed contracts, consistent with SECOP II's phased and initially
    voluntary rollout. Not a gap in extraction.
17. **2,166 supplier IDs (1.2% of contracts) carry more than one spelling of the name.** Mostly
    insurers appearing alone and inside *uniones temporales*. `dim_proveedor` keeps one display
    name per ID and exposes `nombres_por_documento` so the variance is visible.

---

## 7. The infrastructure we built (Terraform)

### What exists in GCP right now

| Resource | Name | Purpose |
|---|---|---|
| GCS bucket | `secop2-project-tfstate` | Terraform state. Created **by hand**, not by Terraform |
| GCS bucket | `secop2-project-secop-lake` | The data lake. Raw NDJSON lands here |
| BQ dataset | `secop_raw` | Landing zone. Append-only, 90-day partition expiry |
| BQ dataset | `secop_staging` | dbt: casting, normalisation, bad-date handling |
| BQ dataset | `secop_marts` | dbt: dimensional models the API reads |
| BQ dataset | `secop_meta` | Watermarks, run fingerprints, load audit log |
| Service account | `sa-secop-pipeline` | Writes GCS + raw + meta. Reads the Socrata secret |
| Service account | `sa-secop-dbt` | **Reads** raw, **writes** staging + marts |
| Service account | `sa-secop-dashboard` | **Reads** marts only. Nothing else |
| Artifact Registry | `us-central1-docker.pkg.dev/secop2-project/secop` | Container images for Airflow to run |
| Secret | `socrata-app-token` | API token. Value loaded via gcloud, never via Terraform |

### What each file does

| File | Contains | Why it's separate |
|---|---|---|
| `versions.tf` | `terraform {}` block: required version, provider + `~> 6.0` constraint, GCS backend. Plus the `provider "google"` block | Settings for Terraform itself, not for any resource |
| `variables.tf` | Declarations of `project_id` and `developer_email` — name, type, description. **No values** | Declaration and value are separated so the repo is runnable by someone else |
| `terraform.tfvars` | The actual values. Auto-loaded, no flag needed | The one file another person would edit to run this |
| `apis.tf` | `google_project_service` × 7 via `for_each` | Enabling APIs is a prerequisite for everything, so it stands alone |
| `main.tf` | The GCS data lake bucket | Storage layer |
| `bigquery.tf` | `locals.datasets` map + 4 datasets via `for_each` | Warehouse layer |
| `iam.tf` | 3 service accounts, 7 dataset bindings, 1 bucket binding, 3 `jobUser`, 3 impersonation | All authorisation in one place — you can audit permissions by reading one file |
| `registry.tf` | Artifact Registry repo + 2 pull bindings | Image storage |
| `secrets.tf` | Secret **container** + 1 accessor binding | Deliberately no value — see below |
| `outputs.tf` | Bucket name, dataset IDs, SA emails, registry URL | The interface between Terraform and the rest of the project |
| `.terraform.lock.hcl` | Exact provider version + checksums | **Committed.** This is `uv.lock` for Terraform |
| `.terraform/` | Downloaded provider binary, hundreds of MB | **Gitignored.** Regenerable with `terraform init` |

Splitting by concern rather than dumping everything in `main.tf` is a convention, not a
requirement — Terraform reads every `.tf` file in the directory and doesn't care about
filenames. The benefit is that "what can the dbt account do?" is answered by opening one file.

### Partition expiration — the part that is easy to get wrong

**What it does:** BigQuery automatically deletes any partition older than N days. No job to
run, no code. We set 90 days on `secop_raw` only.

**The trap:** "older than" is measured against the **partition's own date value**, not against
when you inserted the row.

Worked example. Suppose we had partitioned raw on `fecha_de_firma` with a 90-day expiry:

```
Today is 2026-07-26. You run the backfill.
It loads a contract signed on 2015-06-11.
That row goes into the partition named 2015-06-11.
BigQuery asks: is 2015-06-11 more than 90 days old?  Yes — by 11 years.
The partition is deleted, possibly within hours.
No error. The load reported success.
```

You would run a 250-request backfill, watch it finish cleanly, and end up holding roughly the
last three months of contracts.

**Why our design avoids it:** raw is partitioned on `ingestion_date`, so every partition written
today is stamped *today* and lives 90 days from today. That is what "keep the last 90 days"
actually means.

This is why "raw is partitioned by **load date**, not business date" is a rule and not a
preference.

**Why only raw expires:**

- `secop_raw` is a **replay buffer**. If a dbt model has a bug, you re-run the transforms
  against raw instead of re-downloading 5.87M rows from Socrata. Ninety days is plenty of time
  to notice a bug, and monthly full refreshes append 5.87M rows each — without expiry it grows
  without bound.
- `secop_staging` / `secop_marts` / `secop_meta` are the **source of truth** and never expire.
  Expiring `secop_meta` in particular would delete the watermark and silently break incremental
  loading forever.

**Why not table expiration:** BigQuery also offers `default_table_expiration_ms`, which deletes
the **whole table**. Set that on a dataset and dbt's marts would vanish 90 days after creation.
Partition expiration prunes old slices while the table persists — the right tool for a rolling
window.

### Terraform concepts this phase taught

**State.** Terraform keeps a JSON record of what it created and diffs three things on every
run: your config, the state file, and live GCP. That comparison is the entire product. Delete a
resource from config → Terraform destroys it. Change something by hand in the console →
Terraform changes it back (we proved this with the versioning experiment). Lose the state file
→ Terraform loses all knowledge of what it built and your infrastructure becomes orphaned.
That is why state lives in a bucket with versioning on, and why that bucket is created by hand:
Terraform cannot store the record of a bucket inside the bucket it hasn't created yet.

**Plan symbols.** `+` create · `-` destroy · `~` update in place · **`-/+` destroy and
recreate**. The last one is the one to stop and read. Some arguments (a bucket's `name` or
`location`) cannot be changed in place, so editing them silently means deletion and rebuild —
and with `force_destroy = true`, your data goes with it.

**State locking.** Terraform writes a lock marker to the state bucket before touching anything,
so two people running `apply` simultaneously block instead of corrupting state.

**`for_each` vs `count`.** `count` addresses by index (`[0]`, `[1]`); delete a middle item and
everything after it shifts, so Terraform destroys and recreates resources you never touched.
`for_each` addresses by key (`["secop_raw"]`), which is a stable identity. **Use `for_each` for
anything with a natural name.** `count` is only for genuinely interchangeable copies.

**`_member` vs `_binding` vs `_policy`.** `_member` adds one member to one role — additive and
safe. `_binding` owns every member of a role and removes any not in your list. `_policy` owns
the entire policy and will happily delete your own Owner role, permanently locking you out of
the project. **Everything here uses `_member`.**

**Resource-scoped vs project-scoped IAM.** We grant `dataEditor` on specific datasets, not on
the project. The exception is `roles/bigquery.jobUser`, which **must** be project-level because
a query job is a project resource — there is nowhere else to grant it. `dataEditor` without
`jobUser` lets an identity own a table but not run a single query against it, which produces a
"permission denied" that looks like a dataset problem and isn't.

Also: `google_project_iam_member` requires an explicit `project` argument even though the
provider sets a default. Deliberate — it's the highest-blast-radius binding available, so the
provider refuses to infer the target.

**Impersonation instead of key files.** No service account JSON key exists anywhere in this
project. Instead your Google account holds `roles/iam.serviceAccountTokenCreator` on each SA
and mints tokens that expire in an hour. A downloaded key is a permanent credential that ends
up in shell history, Docker layers, and sometimes git commits — leaked SA keys are among the
most common GCP compromise vectors. Revoking impersonation is one IAM change; revoking a key is
a hunt for every copy of a file.

**Secrets are never in Terraform.** State records every resource attribute in plaintext, so a
token written in `.tf` or `.tfvars` ends up readable in the state bucket. Terraform creates the
empty secret container; the value is added out of band with
`gcloud secrets versions add --data-file=-`. Use `echo -n` — a trailing newline in the token
produces a confusing 403 from the API.

**BigQuery has its own IAM vocabulary.** `bq show` reports `dataEditor` as `WRITER` and
`dataViewer` as `READER`. BigQuery predates unified IAM and kept its ACL model.

### Known default worth documenting in the README

Every BigQuery dataset is created with `projectWriters → WRITER` and `projectOwners → OWNER`
built in. That means **any identity holding project-level `roles/editor` automatically gets
write access to all four datasets**, bypassing the per-dataset scoping.

The default compute service account (`763137100388-compute@developer.gserviceaccount.com`)
holds `roles/editor` by default and is therefore a writer on every dataset. We don't use it —
the dashboard runs as `sa-secop-dashboard` explicitly — but it exists. Stripping `roles/editor`
from it can break Cloud Build and other Google-managed services in surprising ways, so the
right move is to know it's there and say so, not to silently leave it undocumented.

---

## 8. The extractor (step 2) — what we built and what it proved

### The five modules

| File | Owns | Deliberately does NOT know about |
|---|---|---|
| `config.py` | Env-driven settings, validated at import. Token from `.env` or Secret Manager | Anything downstream |
| `socrata.py` | HTTP session, retry/backoff, keyset pagination, fingerprint | GCS, BigQuery |
| `storage.py` | Pages → gzipped NDJSON → GCS at a deterministic path | The API, BigQuery |
| `loader.py` | GCS → BigQuery raw, partition-scoped truncate | The API, watermarks |
| `watermark.py` | Watermark + run audit log in `secop_meta` | Everything else |
| `extract.py` | Conductor: window planning, run lifecycle, watermark safety | — |

The split matters because `socrata.py` is testable with no cloud credentials, and because when
extraction breaks at 3am there is exactly one file to read.

### The raw table shape — JSON payload, not flat columns

```
ingestion_date      DATE       ← partition column (LOAD date, never a business date)
extracted_at        TIMESTAMP
run_id              STRING     ← joins to secop_meta.load_runs
source_fingerprint  STRING     ← which source snapshot this row came from
window_label        STRING     ← "2025-01"
id_contrato         STRING     ← promoted out for clustering and dedup
payload             JSON       ← the untouched source record, all 85 fields
```

**Why the whole record goes in one JSON column:** a new source column lands in `payload`
automatically instead of breaking the load. SECOP II is a government portal and its schema
*will* change. The cost is that querying one field reads the whole blob (4.8 GiB per full
staging rebuild) — inside the 1 TB free tier. This is what Fivetran and Airbyte do.

`id_contrato` is promoted to a real column because dbt filters and joins on it constantly and
you cannot cluster on a JSON extraction.

Nested objects still work: `JSON_VALUE(payload.urlproceso.url)` reaches into `urlproceso`
without any special handling at load time.

### Where idempotency actually comes from

Two mechanisms, neither of them clever:

1. **Deterministic GCS path.** `raw/contratos/ingestion_date=YYYY-MM-DD/window=YYYY-MM.jsonl.gz`
   is a pure function of (date, window). Re-running overwrites the same object.
2. **Partition decorator on load.** `contratos$20260728` with `WRITE_TRUNCATE` replaces *one*
   partition. Without the decorator, `WRITE_TRUNCATE` wipes the entire table — 5.46M rows gone
   because you re-ran one window.

Verified by running the same window twice and confirming one object, same row count.

### The ordering rule — the single most important line in the pipeline

```
extract → upload to GCS → load to BigQuery → THEN advance the watermark
```

Advance it any earlier and a failure between the two steps leaves the watermark **ahead of the
data**. The next run starts from the advanced position, skips the gap, and reports success. Rows
are lost permanently and nothing errors.

Proven under an abrupt `kill`: the run died mid-extraction, the run log kept `status='running'`,
and the watermark did not move.

### Other defensive choices worth keeping

- **Temp file then upload, never stream to GCS.** A crash mid-window leaves *no* object rather
  than a truncated one that the next load would happily read as complete.
- **Explicit BigQuery schema, never autodetect.** Autodetect samples rows and can infer
  different types on different runs, producing a mismatch failure you did not cause.
- **`require_partition_filter = True` on raw.** Any query without an `ingestion_date` filter is
  rejected outright. Annoying during exploration; makes the most expensive possible mistake
  impossible.
- **`max_bad_records=0`.** A "successful" load that silently dropped rows is worse than no load.
- **DML `INSERT` for the watermark, not `insert_rows_json`.** Streaming inserts land in a buffer
  that is not immediately consistent for reads — unusable for state read back on the next run.
- **Row-count reconciliation per window.** `expected` from a server-side `count(1)` compared to
  rows actually written, tolerance = the known 0.005% duplication rate.

### What the backfill proved

Ran as **12 yearly chunks**, not one 134-window run, after the single-run attempt died on a read
timeout at window 79. Each chunk is independently retryable; a timeout costs one year, not
everything. Chunks write into the same `ingestion_date=` folder and each load wildcards the whole
folder, so the partition always holds the complete set — wasteful, fully idempotent.

| | |
|---|---|
| Rows loaded | **5,457,450** |
| Bytes processed | 22.8 GB |
| Wall time | 1h 48m |
| Distinct `fingerprint_start` across all 12 chunks | **1** |
| API count vs BigQuery count | **drift = 0** |

**One fingerprint across every chunk** means all twelve runs read the same source snapshot — the
run-level consistency guarantee we appeared to give up by chunking actually held, and we have
evidence rather than hope.

**Drift = 0** means the duplicate-pair page-boundary risk never materialised: all 309 duplicated
IDs sat inside pages, never as a page's final row, so no twin was skipped by the
`id_contrato > last_id` seek. Both copies are in raw, which is correct — deduplication is dbt's
job, not extraction's.

### Two bugs found, and why they matter

| Bug | Consequence | Fix |
|---|---|---|
| `new_watermark = end - 1 day` took the *requested* range as truth | Backfill loop ended at `2027-01-01`, so the watermark was set to **2026-12-31 — five months in the future**. Next incremental would compute an empty window and silently skip everything | `min(end - 1 day, date.today())`. **A watermark must reflect data actually loaded, never a date you asked for** |
| `finish_run` logged `ctx and windows_done` | Truthy-and expression printed the wrong number by accident. Would misreport during an incident | Store `windows_total` on `RunContext` |

The first is the same failure class as the partition-expiry trap: an operation that reports
success while quietly destroying correctness.

### Source refresh cadence — claim softened

Profiling on Jul 24 suggested a daily republish at ~08:28 UTC. By Jul 28 the fingerprint still
read `2026-07-27T08:53:16.679Z`, and the republish time drifts ~25 minutes between days. So the
README should say **"typically daily"**, not state it as fact. Schedule Airflow at **11:00 UTC**
for margin. Correctness does not depend on this — the fingerprint check catches a mid-run
republish either way.

### Operational notes

```bash
uv run secop-elt backfill --start 2020-01-01 --end 2021-01-01
uv run secop-elt incremental
```

- Long runs: `caffeinate -i nohup ... > backfill.log 2>&1 &` (macOS sleep kills the process).
- `status='running'` rows older than a few hours = a crashed run. This is a real monitoring
  query for the Airflow phase.
- Clear leftover objects from `ingestion_date=<today>/` before a fresh backfill — the loader
  wildcards the whole folder and would sweep in test files.

---

## 9. dbt — staging layer (step 4, part 1)

### The shape of the layer

```
secop_raw.contratos          5,457,450 rows   JSON payload, one row per contract per load
        │
        ▼  stg_contratos     5,457,149 rows   typed, cleaned, deduplicated
        │
        ▼  marts             not built yet
```

301 rows removed. That number reconciles exactly: profiling found **309** duplicate
`id_contrato` pairs across the *whole* dataset, but staging filters out unsigned contracts
*before* deduplicating, and 8 of those pairs lived among the drafts and cancellations. 301
signed + 8 unsigned = 309. A discrepancy you can account for precisely is a different thing
from one you cannot.

### Every file, and what it does

| File | Purpose |
|---|---|
| `dbt/pyproject.toml` | dbt's **own** dependency set: `dbt-core`, `dbt-bigquery`, Python `>=3.12,<3.13`. No `[build-system]` — this is a manifest for a directory of SQL, not an importable package |
| `dbt/profiles.yml` | Connection config. **Committed to the repo**, which is only possible because it holds no credentials — see below |
| `dbt/dbt_project.yml` | Project manifest: paths, per-layer materialisation, where test failures land |
| `dbt/packages.yml` | `dbt_utils` — used for `accepted_range`. In essentially every production dbt project |
| `dbt/macros/generate_schema_name.sql` | Override that stops dbt writing to `secop_staging_secop_marts` |
| `dbt/models/staging/sources.yml` | Declares `secop_raw.contratos` as a source + freshness thresholds |
| `dbt/models/staging/stg_contratos.sql` | The staging model |
| `dbt/models/staging/schema.yml` | 10 generic tests |
| `dbt/tests/assert_fecha_firma_in_range.sql` | Singular test: partition column sanity |
| `dbt/tests/assert_staging_reconciles_to_raw.sql` | Singular test: row-count reconciliation |

Gitignored: `dbt/target/`, `dbt/dbt_packages/`, `dbt/logs/`. All regenerable.

### Why dbt gets a separate Python environment

dbt lives in `dbt/` with its own `pyproject.toml` and lockfile, isolated from the extractor at
the repo root.

**Nothing conflicts today.** `dbt-core` and `requests` coexist fine. The isolation buys the
Airflow step: Airflow pins `pydantic`, `protobuf` and `jinja2` at versions dbt-core refuses, and
merging them is the specific anti-pattern reviewers look for. Building the boundary now means
the Dockerfiles at step 5 are two simple files instead of a dependency fight — and four separate
lockfiles in one repo is an argument you don't have to make in words.

### Why `profiles.yml` can be committed

The dbt convention is to keep `profiles.yml` in `~/.dbt/`, outside the repo, because it normally
holds credentials. Most tutorials tell you to download a service account JSON key and point
`keyfile:` at it.

Ours contains an email address and a project ID — both already public in the Terraform. That is
the payoff from the IAM phase:

```yaml
method: oauth                       # Application Default Credentials
impersonate_service_account: sa-secop-dbt@secop2-project.iam.gserviceaccount.com
```

dbt authenticates as **you**, then mints a one-hour token as `sa-secop-dbt`, which holds
`dataViewer` on raw and `dataEditor` on staging + marts. A broken model cannot touch the landing
zone. No key file exists anywhere in the project.

Other settings worth knowing:

| Setting | Value | Why |
|---|---|---|
| `location` | `us-central1` | Must match the datasets and the bucket. A mismatch produces "Not found: Dataset" errors that look like a permissions problem |
| `threads` | 4 | Concurrent BigQuery jobs |
| `priority` | `interactive` | `batch` queues the job and can wait indefinitely — fine when scheduled, painful when iterating |
| `maximum_bytes_billed` | 20 GiB | Hard ceiling per query. BigQuery **aborts** a runaway job rather than billing for it. Default is `None` |

### The `generate_schema_name` override — a trap that costs an afternoon

By default, when a dbt model declares a custom schema, dbt **concatenates** it onto the target
schema:

```
target dataset:   secop_staging
model +schema:    secop_marts
dbt would create: secop_staging_secop_marts     ← not what we want
```

You would end up with `secop_staging_secop_marts` and `secop_staging_secop_staging` sitting
beside the four datasets Terraform provisioned, created silently because dbt has permission to.

The default exists for a reason — on a shared warehouse it namespaces each developer's output so
two people running `dbt run` don't overwrite each other. We don't have that problem: the datasets
are provisioned by Terraform with per-dataset IAM. The macro in `macros/generate_schema_name.sql`
uses the custom name verbatim instead.

This override is also what makes the `--store-failures` fix a one-liner (below).

### Materialisation per layer, and one correction

`dbt_project.yml` sets a default per layer:

| Layer | Materialisation | Why |
|---|---|---|
| `staging` | `view` (default) | Views store nothing and always reflect current raw |
| `intermediate` | `ephemeral` | Inlined as a CTE into whatever selects from it. No object in BigQuery at all |
| `marts` | `table` | The dashboard hits these on every page load; a view would re-scan the fact table each time |

**Correction made during this phase:** the `view` default is wrong for `stg_contratos`
specifically, so the model overrides it to `table` in its own config block. A view re-runs its
SQL on every select, and this model extracts ~35 fields from a JSON blob across 5.46M rows — so
four marts reading a staging view would scan 4×4.8 GiB instead of 4.8 GiB once.

**Materialisation is a per-model cost decision, not a per-layer one.** The layer default is a
starting point.

**Note on the current `dbt build` warning.** Every run currently prints:

```
[WARNING]: Configuration paths exist in your dbt_project.yml file which do not apply
to any resources. There are 2 unused configuration paths:
- models.secop2.intermediate
- models.secop2.marts
```

That is expected — the config blocks exist, the directories are empty. It disappears when the
first mart model lands. Worth knowing so it isn't mistaken for a real problem, and worth
remembering that a permanent benign warning is exactly how a real warning gets ignored.

### `stg_contratos` — what it actually does

Config: `materialized='table'`, partitioned **monthly** on `fecha_de_firma`, clustered on
`departamento, tipo_de_contrato, nombre_entidad`.

Four CTEs in dbt's conventional shape — `source` (import, no logic) → `extracted` (JSON to
columns) → `cleaned` (normalise, null bad values) → final `select` with the dedup.

**Every transformation, and the profiling finding that motivated it:**

| Transformation | Why |
|---|---|
| `where ingestion_date >= '2015-01-01'` in the source CTE | **Mandatory.** Raw has `require_partition_filter = True`, so an unfiltered scan is rejected outright. A permissive filter is still a filter |
| `json_value(payload.x)` for ~35 fields | Extract from the JSON blob. Nested objects work directly: `json_value(payload.urlproceso.url)` |
| `nit_entidad` cast to STRING | Typed `number` at source, but it is an identifier. Numeric destroys leading zeros and breaks joins |
| `safe_cast(... as datetime)`, not `timestamp` | Source dates carry no timezone offset. `TIMESTAMP` imposes a UTC assumption that isn't in the data and shifts dates silently |
| `safe_cast(... as numeric)` for money | `NUMERIC`, not `FLOAT64`. Binary floats accumulate rounding error when summed over millions of rows |
| `case` mapping on `estado_contrato` and `sector` | Publisher mixes casing within one column: `terminado` beside `Cerrado`, `defensa` beside `Educación Nacional`. Explicit mapping rather than `INITCAP`, which would mangle `No aplica/No pertenece` |
| Bad dates nulled via `between '2010-01-01' and '2040-12-31'` | Source contains year 19 and year 8201. Null them and count them in a test rather than dropping the rows |
| `nullif(valor_del_contrato, 0)` | **40,858 rows** have a zero contract value. Dividing by zero produces garbage execution rates in Q4 — null now, report the count |
| `nullif(referencia_contrato, '-')` | Free-text column where `-` appears 98 times |
| Sentinel `documento_proveedor` values nulled | 31 placeholder values over 15,385 contracts (`No Definido`, zero-runs, `N/A` and case variants). Caught by two rules: `regexp_contains(x, r'^0+$')` and an `upper(trim(x))` list. **Not truncated** — length 10 is 97.5% *cédulas*, so `substr(x,1,9)` would merge different people |
| `where fecha_de_firma_dt is not null` | Excludes unsigned contracts. Required, not optional: a NULL partition column would land everything in one partition |

### The NIT normalisation — DONE

Section 10 proved that 503 distinct NITs carry the *dígito de verificación* concatenated,
covering 456,014 contracts, and that 488 of them validate against modulo 11. This is the
amendment that closed it.

**Two column changes**, split across the CTE boundary:

| CTE | Column | Definition |
|---|---|---|
| `extracted` | `nit_entidad_raw` | `json_value(payload.nit_entidad)` — the existing extraction, renamed |
| `cleaned` | `nit_entidad_raw` | passed through unchanged, for audit |
| `cleaned` | `nit_entidad` | `substr(nit_entidad_raw, 1, 9)` — the canonical key |

**Why it had to be split across two CTEs.** BigQuery will not let you reference a column alias
elsewhere in the same `SELECT` list, so this fails with *unrecognized name*:

```sql
select
  json_value(payload.nit_entidad) as nit_entidad_raw,
  substr(nit_entidad_raw, 1, 9)   as nit_entidad     -- ✗
```

The `source → extracted → cleaned → select` shape already solves it: extract under the raw name
in one CTE, derive in the next. That is a second argument for the convention beyond readability —
it gives you somewhere to stand when a derived column depends on another derived column.

**Why the normalised value keeps the plain name `nit_entidad`.** Every mart, test and API filter
will reference this key. Naming the normalised column something like `nit_entidad_norm` means
spending the rest of the project remembering which of two similarly-named columns to join on, and
eventually joining on the wrong one and getting plausible-looking results. One canonical name,
one canonical meaning, the original preserved beside it. The cost is that any query written
against staging before the change silently changes meaning — a cost that was exactly zero on the
day it was made, because no marts existed. It was the last moment that was true.

**Two tests, and the severity argument matters more than the tests.**

| Test | Predicate | Severity | Reasoning |
|---|---|---|---|
| `dbt_utils.expression_is_true`, model-level | `length(nit_entidad) between 7 and 9` | **error** | Asserts the truncation fired. If it silently stopped, every mart would build on fragmented keys and `unique` on `dim_entidad` would still pass |
| `assert_nit_merge_count`, singular | `count(distinct raw) - count(distinct norm) != 129` returns rows | **warn** | 129 is a snapshot of today's source, **not an invariant of the transformation.** A new entity adopting the DV alongside an existing twin makes it 130 — a *correct* merge that an `error` test would halt the pipeline over. What this buys is drift detection: a jump to 400 means the source changed shape |

The predicate is `between 7 and 9`, not `= 9`. See section 5 — `= 9` was written first, from a
profile that had examined the 503 ten-character NITs in detail and never counted the other 4,385.
Six are 7–8 characters and `substr` does not pad, so the test would have failed on the first
build and blocked every downstream model.

**Note on singular-test mechanics:** a singular test is a query that must return **zero rows**,
so the `where` clause states the condition for *failure*, not for success. Severity for a
singular test lives in a `{{ config(severity='warn') }}` block at the top of the `.sql` file —
there is no YAML entry for it unless the file is separately declared in `schema.yml`.

**Verified after the build**, every number predicted before running:

| | expected | actual |
|---|---|---|
| `count(*)` | 5,457,149 | ✅ 5,457,149 — dedup untouched |
| `count(distinct nit_entidad_raw)` | 4,888 | ✅ 4,888 — raw form preserved |
| `count(distinct nit_entidad)` | 4,759 | ✅ 4,759 — exactly 4,888 − 129 |
| `countif(length(nit_entidad) = 10)` | 0 | ✅ 0 — fired on all 503 |
| `min(length(nit_entidad))` | 7 | ✅ 7 — the six short ones untouched |

**The delta landing on exactly 129 is the part worth pausing on.** It confirms truncation merged
precisely the NITs that had a nine-digit twin and collapsed nothing else — the 374 without a twin
were canonicalised without merging into anything. That is what "safe by construction" was
supposed to mean, predicted before the run and confirmed after.

**Do not** apply the same treatment to `documento_proveedor`. It has not been profiled and
supplier IDs include *cédulas*, foreign tax IDs and consortium identifiers with different length
rules. Profile first (section 11, step 0), then decide.

### CTEs and window functions — the concepts

**A CTE** is a named query defined before the main query and referred to by name. Mechanically a
subquery you gave a name to; it exists for one statement and creates nothing in the database.
Three reasons they matter: naming replaces nesting (read top-down instead of inside-out), reuse
without repeating the body, and it is the dbt convention every reviewer expects —
`source` → `transform` → `select`.

**A window function** computes across a group of rows but **keeps every row**, unlike an
aggregate which collapses them:

```sql
-- aggregate: 34 rows out, individual contracts gone
select departamento, count(*) from contracts group by departamento

-- window: 5.46M rows out, each now knows its department's count
select id_contrato, count(*) over (partition by departamento) from contracts
```

`OVER (...)` is what makes it a window function. `PARTITION BY x` splits rows into groups like
`GROUP BY` but rows survive; `ORDER BY y` ranks rows within each group.

Three ranking functions, and the difference decides which one you use:

```
values:      100  100   90   80
ROW_NUMBER:    1    2    3    4     ← arbitrary tiebreak, always unique
RANK:          1    1    3    4     ← ties share, then skip
DENSE_RANK:    1    1    2    3     ← ties share, no skip
```

**`ROW_NUMBER` for deduplication** — you want exactly one survivor. `RANK` would return both
members of a tie, which is the thing you are trying to eliminate.

**`QUALIFY`** filters on a window function. You cannot do this in `WHERE`, because `WHERE` runs
before window functions are computed. Portable SQL needs a wrapping subquery; BigQuery (and
Snowflake, DuckDB) give you `QUALIFY` instead. Not standard SQL — it will not port to Postgres.

**One more window pattern already used in the profiling, and needed again in the marts:** a
window with `PARTITION BY` and **no** `ORDER BY` computes an aggregate over the whole partition
and attaches it to every row. `count(*) / sum(count(*)) over ()` — an empty `OVER ()` — divides
each group's count by the grand total, which is how you get a percentage-of-whole column without
a self-join or a second pass. Section 10's bucket-distribution query uses exactly that, and Q2
(supplier concentration) will need `sum(valor) over (partition by entity)` as the denominator
next to each supplier's own total.

### The dedup, and why it needs both ordering keys

```sql
qualify row_number() over (
    partition by id_contrato
    order by ingestion_date desc, extracted_at desc
) = 1
```

Two independent causes of duplication:

1. **Within one load** — the 309 byte-identical source pairs. Either copy is fine.
2. **Across loads** — once daily incrementals run, a contract signed today and amended next week
   appears in *two* `ingestion_date` partitions. You want the newer one.

`ingestion_date DESC` handles (2). `extracted_at DESC` breaks same-day ties. (1) resolves
arbitrarily, which is correct precisely because we verified the rows are byte-identical.

### The tests — 15, all passing

**Two severities, and choosing between them is a design decision:**

| Severity | Behaviour | Use for |
|---|---|---|
| `error` | Run fails, downstream models don't build | Structural guarantees |
| `warn` | Logged, pipeline continues | Things that legitimately change |

Put `accepted_values` on `sector` at `error` and the day Colombia creates a new ministry your
entire pipeline stops. That is not data quality, that is brittleness — but you still want to
know it happened. Conversely a duplicate `id_contrato` means the dedup broke, and building marts
on top of that is worse than failing.

| Test | Column | Severity | Catches |
|---|---|---|---|
| `unique` | `id_contrato` | error | Dedup logic broke |
| `not_null` | `id_contrato`, `fecha_de_firma`, `nit_entidad`, `nit_entidad_raw` | error | Key integrity |
| `accepted_values` | `estado_contrato`, `orden`, `rama`, `origen_recursos`, `destino_gasto` | **warn** | New category value at source |
| `dbt_utils.accepted_range` | `valor_del_contrato` | error | Negative or zero contract value |
| `dbt_utils.expression_is_true` | model-level, `length(nit_entidad) between 7 and 9` | error | The DV truncation silently not firing |
| `assert_fecha_firma_in_range` | — | error | A bad date reaching the partition column |
| `assert_staging_reconciles_to_raw` | — | error | Dedup silently dropped more than it should |
| `assert_nit_merge_count` | — | **warn** | Source changing shape: the 129 known merges drifting |

The enumerations in the `accepted_values` tests came directly from the profiling in section 3 —
the shell commands paid for themselves twice.

**`assert_staging_reconciles_to_raw` is the one worth pointing at in an interview.** It is not a
column constraint. It asserts that a transformation preserved what it was supposed to preserve:
`count(distinct id_contrato)` in raw where the contract is signed, compared to `count(*)` in
staging. Any mismatch returns rows and the test fails.

### `--store-failures` and the permission wall

```
Access Denied: User does not have bigquery.datasets.create permission
```

dbt wanted to create a dedicated `dbt_test__audit` dataset for failure tables.
`sa-secop-dbt` cannot create datasets — by design.

Two options: grant `bigquery.user` at project level (undoes the scoping), or point failure
tables at a dataset the account already owns. We took the second, one line in `dbt_project.yml`:

```yaml
data_tests:
  secop2:
    +schema: secop_staging
```

**The error was the IAM design working**, confirmed under real conditions rather than assumed.
And this fix is only one line because of the `generate_schema_name` override — without it dbt
would have asked for `secop_staging_dbt_test__audit`.

`--store-failures` writes failing rows to a table instead of just counting them. The default
output tells you *that* 47 rows failed, not *which*.

### dbt 1.12 syntax — the deprecations

dbt 1.12 moved test and source configuration. Three rules:

| Old | New |
|---|---|
| `tests:` | `data_tests:` |
| test parameters (`values`, `min_value`) at top level | nested under `arguments:` |
| `severity`, `where` at top level | nested under `config:` |

Sources: `freshness` and `loaded_at_field` move inside `config:`.

Fixed immediately rather than deferred — 11 warnings on every run trains you to ignore output,
and that is how a real failure gets missed.

### Source freshness — the check that catches a silent pipeline

```yaml
config:
  freshness:
    warn_after: {count: 26, period: hour}
    error_after: {count: 48, period: hour}
  loaded_at_field: extracted_at
```

`dbt source freshness` fails if raw has not been refreshed. This catches "the extractor silently
stopped running" — the failure mode that otherwise surfaces as a stale dashboard nobody
questions. 26 hours allows for the daily schedule plus drift in the source's republish time.

### Incremental materialisation — evaluated and rejected

Staging is a full rebuild: **4.8 GiB scanned, 9.68 s** for the model, 24.21 s for the whole
`dbt build` including all 12 tests. The obvious optimisation is `materialized='incremental'`.
We are not doing it, and the reasoning belongs in the README:

- **`unique_key` MERGE**: BigQuery must scan the target table to find matching keys. Without a
  partition filter on the target side that is a full-table scan on every run — potentially
  *more* expensive than the 4.8 GiB rebuild it was meant to avoid.
- **`insert_overwrite`**: replaces whole partitions of `fecha_de_firma`. Works because a
  signature date never changes — but risks overwriting a complete month with a partial one if
  the incremental window only pulls part of it.
- **The arithmetic**: 4.8 GiB per rebuild against a 1 TB monthly free tier is ~200 rebuilds.

README line: *"Staging is a full rebuild (4.8 GiB, ~10s). Incremental materialisation was
evaluated and rejected — MERGE on a 5.5M-row table costs more than the rebuild, and
insert_overwrite risks partial-partition replacement. Marts use incremental only where measured
bytes justify it."*

**"I chose not to optimise, and here is the arithmetic" beats premature optimisation.**

### Verified numbers

| | |
|---|---|
| Rows in | 5,457,450 |
| Rows out | **5,457,149** (`= distinct id_contrato`) |
| Removed | 301 signed duplicates (+ 8 unsigned, filtered earlier) |
| `fecha_de_firma` range | 2015-06-11 → 2026-07-25 |
| Zero-value contracts nulled | **40,858** (0.75%) |
| Bad `fecha_inicio` nulled | **80,644** |
| Distinct `nit_entidad_raw` | **4,888** |
| Distinct `nit_entidad` (normalised) | **4,759** — 129 merged |
| 10-character NITs remaining | **0** |
| Sentinel `documento_proveedor` nulled | **15,385** (31 distinct placeholder values) |
| Distinct `documento_proveedor` after nulling | **1,201,629** (from 1,201,660) |
| Bytes scanned per full build | **4.8 GiB** (not the ~10 GB estimated — columnar compression) |
| Model build time | 10.36 s |
| Full `dbt build` (model + 15 tests) | 27.37 s |
| Tests | **16 / 16 pass** (15 data tests + the model) |

Adding three tests, a derived column and two cleaning rules cost **~3 s** of wall time and no
additional bytes — the new columns are string operations on values already being read. Worth
knowing before arguing about whether a test is affordable.

**One reconciliation worth keeping.** The sentinel-listing query used `LIMIT 30` and its rows
summed to 15,384 contracts, but the actual null count came back 15,385 and distinct IDs dropped
by 31, not 30. The limit had cut off exactly one placeholder holding one contract.
1,201,660 − 31 = 1,201,629 ✓. Same shape as the 309-vs-301 duplicate reconciliation: **a gap you
can account for precisely is a different thing from one you cannot.**

### Why `secop_staging` filled up with extra tables

Running `dbt test --store-failures` creates **one table per test** — 12 tests, 12 tables, named
after the test (`unique_stg_contratos_id_contrato`,
`accepted_values_stg_contratos_estado_contrato__...`, and so on). dbt creates them even when a
test passes, so they mostly hold 0 rows.

They landed in `secop_staging` because of the one-line fix for the permission wall
(`data_tests: secop2: +schema: secop_staging`). That fix was correct but has this side effect:
audit tables sit beside real models.

Three ways to handle it, in increasing order of correctness:

1. **Drop them and only use `--store-failures` when actually debugging a failure.** It is a
   diagnostic flag, not something to run routinely.
2. **Leave them.** They are tiny and clearly named. Slightly untidy.
3. **Give them their own dataset.** Add `secop_test_failures` to `locals.datasets` in
   `terraform/bigquery.tf`, add a `dataEditor` binding for `sa-secop-dbt` in `iam.tf`, then set
   `+schema: secop_test_failures`. Roughly six lines of Terraform.

**Status: option 1 done — the audit tables have been dropped and `secop_staging` holds only
`stg_contratos`.** Option 3 remains the right answer for the portfolio piece and is cheap
Terraform work; do it when convenient, before the README screenshots.

```bash
for t in $(bq ls -n 1000 secop2-project:secop_staging | grep -E "accepted_values|not_null|unique|dbt_utils|assert_" | awk '{print $1}'); do
  bq rm -f -t "secop2-project:secop_staging.$t"
done
bq ls secop2-project:secop_staging     # should leave only stg_contratos
```

---

## 10. Mart pre-flight profiling — read this before writing any mart SQL

*This section is new. Everything in it was produced by eight BigQuery queries run against
`stg_contratos` after staging was complete and before any mart existed. Two of the answers
reversed decisions already written down in this file as recommendations, and one invalidated a
dashboard question. That is the argument for the section existing at all.*

### Why this round happened

Section 9 ended with an "open question for the marts" about the `dim_entidad` grain, plus a
recommendation. The recommendation was written from the source-level profile in section 3, which
had `count(distinct nombre_entidad) = 6,425` but had **never counted distinct `nit_entidad`.**
A recommendation about which of two columns should be a key, written without ever counting one
of them, is a guess wearing a suit.

Three gaps were identified before writing any SQL:

1. `count(distinct nit_entidad)` had never been measured.
2. `valor_pagado` had never been profiled at all, and Q4 rests entirely on it.
3. `documento_proveedor` had never been profiled, and `dim_proveedor` rests entirely on it.

Gaps 1 and 2 are closed below. **Gap 3 is still open** and is step 0 of section 11.

### Q-A · Cardinality of the two candidate entity keys

```sql
SELECT COUNT(DISTINCT nit_entidad)   AS nits,
       COUNT(DISTINCT nombre_entidad) AS names,
       COUNTIF(nit_entidad IS NULL)   AS null_nit
FROM `secop2-project.secop_staging.stg_contratos`;
```

| nits | names | null_nit |
|---|---|---|
| **4,888** | **5,563** | **0** |

Two readings, one of them wrong:

- ✅ Zero nulls confirms the `not_null` test on `nit_entidad` and means no fallback key is needed.
- ✅ 5,563 names in staging vs 6,425 at source = **862 entities that appear only in unsigned
  contracts**, which staging filters out. Expected, and consistent with the 421,283 unsigned
  rows. Worth recording as a known delta rather than discovering it later as a "missing
  entities" bug.
- ❌ **The wrong reading:** *"`names > nits`, so NITs are the more consolidated key and there is
  no check-digit fragmentation — fragmentation would inflate NITs relative to names."* That
  inference is invalid. Both effects exist simultaneously; the consolidation is much larger, so
  the net is positive and the fragmentation is invisible in the aggregate. Q-C found 503
  fragmented NITs that this query said were not there. **An aggregate that nets two opposing
  effects tells you about neither.**

### Q-B · Is the name variance noise or signal?

The whole grain decision turns on this. If the 675-pair excess is casing and whitespace, collapse
on NIT and move on. If it is semantic, collapsing destroys information.

```sql
WITH pairs AS (
  SELECT nit_entidad,
         nombre_entidad,
         UPPER(TRIM(REGEXP_REPLACE(nombre_entidad, r'[^\p{L}\p{N} ]', ''))) AS name_norm
  FROM `secop2-project.secop_staging.stg_contratos`
  GROUP BY 1, 2
)
SELECT COUNT(DISTINCT nit_entidad)                             AS nits,
       COUNT(*)                                                AS raw_pairs,
       COUNT(DISTINCT FORMAT('%s|%s', nit_entidad, name_norm)) AS normalised_pairs
FROM pairs;
```

| nits | raw_pairs | normalised_pairs |
|---|---|---|
| 4,888 | **5,598** | **5,598** |

**Normalisation collapsed exactly zero pairs.** Uppercasing, trimming and stripping all
non-alphanumeric characters changed nothing. The variance is entirely semantic.

This is a textbook cheap decisive experiment: one query, a hypothesis that would have been
comfortable to believe, and an unambiguous refutation. It also explains itself — if the names
differed only cosmetically, `regexp_replace` would have caught it, and it caught none.

*(Side reconciliation: 5,598 pairs vs 5,563 distinct names — the 35-pair excess is names
appearing under more than one NIT, which Q-D measures at 28 names. 28 names under 2+ NITs
producing 35 extra pairs means a handful appear under three or more. Consistent.)*

### Q-C · What the name variants actually are

```sql
SELECT nit_entidad,
       COUNT(DISTINCT nombre_entidad) AS name_variants,
       COUNT(*)                       AS contracts,
       STRING_AGG(DISTINCT nombre_entidad, ' || ' ORDER BY nombre_entidad LIMIT 4) AS examples
FROM `secop2-project.secop_staging.stg_contratos`
GROUP BY 1
HAVING name_variants > 1
ORDER BY name_variants DESC
LIMIT 20;
```

| NIT | variants | contracts | Examples |
|---|---|---|---|
| `899999034` | **82** | 293,726 | `SENA - REGIONAL SANTANDER`, `SENA DIRECCION GENERAL`, `CENTRO DE COMERCIO Y SERVICIOS - SENA REGIONAL CAUCA` |
| `899999061` | 34 | 178,404 | `ALCALDIA LOCAL DE ANTONIO NARIÑO`, `ALCALDIA LOCAL DE CIUDAD BOLIVAR //`, `.SECRETARÍA DISTRITAL DE SALUD.` |
| `899999239` | 32 | 115,558 | `ICBF REGIONAL AMAZONAS`, `ICBF REGIONAL ANTIOQUIA`, `ICBF REGIONAL ARAUCA *` |
| `899999067` | 32 | 6,873 | `CGR - GERENCIA DEPARTAMENTAL COLEGIADA DE GUAVIARE`, `CGR GERENCIA DEPARTAMENTAL HUILA` |
| `899999069` | 29 | 28,278 | `INSTITUTO COLOMBIANO AGROPECUARIO - ICA`, `... SECCIONAL ATLANTICO` |
| `890399011` | 28 | 204,177 | `CONCEJO DISTRITAL DE SANTIAGO DE CALI`, `DAGMA`, `PLANEACIÓN MUNICIPAL CALI**` |
| `899999114` | 27 | 39,632 | `DEPARTAMENTO DE CUNDINAMARCA - SECRETARIA DE EDUCACION`, `... SECRETARÍA DE COMPETITIVIDAD` |
| `891900272` | 17 | 7,108 | `Departamento Administrativo TIC - Alcaldía de Tuluá`, `... de Arte y Cultura`, `... de Movilidad` |
| `830115226` | 11 | 5,794 | `MINISTERIO DE TRABAJO`, `DIRECCIÓN TERRITORIAL GUAINIA MINISTERIO DEL TRABAJO` |
| `899999027` | 8 | 76,750 | `DANE - DIRECCION TERRITORIAL CENTRO`, `DANE - DIRECCION TERRITORIAL NORTE` |

**This is the finding that reversed the grain decision.** The SENA's 82 "variants" are 82
regional training centres. Bogotá's 34 are the *alcaldías locales* and district secretariats.
Cali's 28 include the city council, the environment department and internal control. Each has
its own budget, its own procurement officer, and its own contracting behaviour.

Collapsing them to one row per NIT, keeping the most common name, would:

- Present the SENA as a single entity holding 293,726 contracts under whichever regional name
  happened to be most frequent — a label that is actively wrong for 99% of the rows it covers.
- **Destroy Q1.** Direct-contracting rate is interesting precisely because it varies between
  units. One national average per NIT is the average of the thing we set out to measure.
- **Destroy Q2.** A supplier holding 60% of one regional office's spend drops to ~1% when the
  denominator becomes national. The concentration signal disappears by construction.
- Fail silently. Every test would still pass. `unique` on NIT would pass — that is the point.

Two independent pieces of dirt visible in the same output, both handled as display-only cleanup
and never in the key: **trailing junk** (`ICBF REGIONAL ARAUCA *`, `PLANEACIÓN MUNICIPAL CALI**`,
`ALCALDIA LOCAL DE CIUDAD BOLIVAR //`, `.SECRETARÍA DISTRITAL DE SALUD.`) and **portal artefacts**
(`... COMPRADOR`, `... - SITIO OFICIAL`, `COMPRADOR ESE CARMEN EMILIA OSPINA PERFIL`).

### Q-D · The reverse direction

If many names span multiple NITs, *neither* column is a clean key and there is a genuine identity
resolution problem no grain choice fixes.

```sql
SELECT COUNT(*) AS names_spanning_multiple_nits
FROM (
  SELECT nombre_entidad
  FROM `secop2-project.secop_staging.stg_contratos`
  GROUP BY 1
  HAVING COUNT(DISTINCT nit_entidad) > 1
);
```

→ **28.** Small, and largely explained by Q-C: e.g. `899999034` (SENA) and `8999990341` are the
same organisation, so any name reported under both counts here. Documented as a limitation, not
solved. Fuzzy entity resolution is a month of work and explicitly out of scope.

### Q-E · The check digit

Q-C's output showed suspicious pairs — `899999034`/`8999990341`, `899999061`/`8999990619`,
`890399029`/`8903990295`. Each is a 9-digit NIT with one extra trailing digit.

```sql
SELECT COUNT(*) AS nits_10_digitos, SUM(contracts) AS contratos_afectados
FROM (
  SELECT nit_entidad, COUNT(*) AS contracts
  FROM `secop2-project.secop_staging.stg_contratos`
  WHERE LENGTH(nit_entidad) = 10
  GROUP BY 1
);
```

→ **503 distinct NITs, 456,014 contracts (8.4% of the table).**

```sql
WITH n AS (SELECT DISTINCT nit_entidad FROM `secop2-project.secop_staging.stg_contratos`)
SELECT COUNT(*) AS diez_digitos,
       COUNTIF(SUBSTR(nit_entidad, 1, 9) IN (SELECT nit_entidad FROM n)) AS con_pareja_de_9
FROM n WHERE LENGTH(nit_entidad) = 10;
```

→ **129 of 503** have a nine-digit twin already present. So 129 are genuine fragmentation and
374 are entities that *always* report with the DV attached.

That result alone does not license truncating anything — it shows a pattern, not a meaning.
The modulo-11 checksum turns the pattern into a fact:

```sql
WITH nits AS (
  SELECT DISTINCT nit_entidad
  FROM `secop2-project.secop_staging.stg_contratos`
  WHERE LENGTH(nit_entidad) = 10 AND REGEXP_CONTAINS(nit_entidad, r'^\d{10}$')
),
calc AS (
  SELECT nit_entidad,
         CAST(SUBSTR(nit_entidad, 10, 1) AS INT64) AS dv_declarado,
         MOD(
           CAST(SUBSTR(nit_entidad,9,1) AS INT64)* 3 + CAST(SUBSTR(nit_entidad,8,1) AS INT64)* 7 +
           CAST(SUBSTR(nit_entidad,7,1) AS INT64)*13 + CAST(SUBSTR(nit_entidad,6,1) AS INT64)*17 +
           CAST(SUBSTR(nit_entidad,5,1) AS INT64)*19 + CAST(SUBSTR(nit_entidad,4,1) AS INT64)*23 +
           CAST(SUBSTR(nit_entidad,3,1) AS INT64)*29 + CAST(SUBSTR(nit_entidad,2,1) AS INT64)*37 +
           CAST(SUBSTR(nit_entidad,1,1) AS INT64)*41
         , 11) AS resto
  FROM nits
)
SELECT COUNT(*) AS total_10d,
       COUNTIF(dv_declarado = IF(resto IN (0,1), resto, 11 - resto)) AS dv_correcto
FROM calc;
```

→ **488 of 503 validate.** 97%.

That is the difference between "these look like check digits" and "these are check digits." The
15 that fail are mistyped DVs whose nine-digit prefix is still the correct NIT. The 374 with no
twin — `8909801583` (Institución Universitaria Pascual Bravo, 26,534 contracts), `8001136727`
(Gobierno Departamental, 25,663), `8002469532` (Fondo Financiero Distrital de Salud, 18,397) —
are entities that consistently include the DV. Truncating them consolidates nothing today but
makes the key canonical, so the day one of them reports without the DV the two forms land on the
same row instead of splitting the entity in half.

**Decision:** `substr(nit_entidad, 1, 9)` in staging. Safe by construction — two NITs sharing all
nine leading digits are the same NIT, so truncation cannot manufacture a collision.

### Q-F · `valor_pagado`, first look

```sql
SELECT COUNT(*)                                   AS rows_total,
       COUNTIF(valor_pagado IS NULL)              AS null_pagado,
       COUNTIF(valor_pagado = 0)                  AS zero_pagado,
       COUNTIF(valor_pagado < 0)                  AS negative_pagado,
       COUNTIF(valor_pagado > valor_del_contrato) AS over_contract,
       COUNTIF(valor_pagado > valor_del_contrato * 1.5) AS over_contract_50pct,
       APPROX_QUANTILES(SAFE_DIVIDE(valor_pagado, valor_del_contrato),100)[OFFSET(50)] AS p50,
       APPROX_QUANTILES(SAFE_DIVIDE(valor_pagado, valor_del_contrato),100)[OFFSET(99)] AS p99
FROM `secop2-project.secop_staging.stg_contratos`;
```

| metric | value | reading |
|---|---|---|
| `rows_total` | 5,457,149 | — |
| `null_pagado` | **0** | Not coverage. The source codes "unknown" as `0` |
| `zero_pagado` | **2,655,289** | **48.7%.** Same trap as the 40,858 zeros in `valor_del_contrato`, 65× larger |
| `negative_pagado` | 0 | Clean. No sign errors |
| `over_contract` | 3,441 | 0.14%. Real overpayments/adjustments exist but are rare |
| `over_contract_50pct` | 414 | The `valor_pagado <= valor_del_contrato * 1.5` mart test will flag 414 rows → **`warn`, not `error`** |
| `p50` | 0.275 | **Meaningless — do not quote.** With 48.7% zeros the median falls inside the zero block |
| `p99` | 1.0 | The distribution is pinned at the top |

**Zero nulls is the trap.** A null rate of 0% reads as perfect coverage on any automated profile
and on any dashboard tile. The gap is fully hidden inside a legal value of the column's own type.
Any `not_null` test would pass. This is worth saying out loud in an interview: *the absence of
nulls is not evidence of coverage when the source has a sentinel value.*

### Q-G · Shape of the distribution, finished contracts only

```sql
SELECT estado_contrato, COUNT(*) AS n,
       COUNTIF(valor_pagado = 0) AS pagado_cero,
       ROUND(COUNTIF(valor_pagado = 0)/COUNT(*),3) AS pct_cero,
       ROUND(APPROX_QUANTILES(IF(valor_pagado>0, SAFE_DIVIDE(valor_pagado,valor_del_contrato), NULL),100)[OFFSET(50)],3) AS p50_sin_ceros
FROM `secop2-project.secop_staging.stg_contratos`
GROUP BY 1 ORDER BY n DESC;
```

| estado_contrato | n | pct zero | p50 excl. zeros |
|---|---|---|---|
| En ejecución | 1,700,202 | 0.562 | 0.967 |
| **Cerrado** | **1,670,003** | **0.342** | **1.000** |
| Modificado | 1,074,531 | 0.559 | 0.948 |
| **Terminado** | **765,358** | **0.430** | **1.000** |
| Aprobado | 211,505 | 0.868 | 0.997 |
| Cedido | 28,510 | 0.356 | 0.768 |
| Suspendido | 6,207 | 0.707 | 0.500 |
| Borrador | 438 | 1.000 | — |
| Prorrogado | 120 | 0.592 | 0.857 |
| Enviado Proveedor | 110 | 1.000 | — |
| En aprobación | 85 | 1.000 | — |
| Cancelado | 80 | 0.975 | 1.000 |

Sums to 5,457,149 exactly — `estado_contrato` has no nulls, and the reconciliation is free
confirmation that the staging state mapping is complete.

**Finding 1 — the benign hypothesis dies.** The hoped-for explanation was "zeros are contracts
still in flight." But 34.2% of `Cerrado` and 43.0% of `Terminado` are zero. ~890k *finished*
contracts report no payment.

**Finding 2 — 713 rows in pre-signature states.** `Borrador` (438), `Enviado Proveedor` (110),
`En aprobación` (85) and `Cancelado` (80) all appear here, meaning they have a `fecha_de_firma`.
Section 3 assumed unsigned ⇔ no signature date; that is true for 421,283 rows and false for
these 713. Marts must filter on **status**, not only on the date.

Then the bucket shape across `Cerrado` + `Terminado` (2,435,361 rows):

| bucket | n | pct |
|---|---|---|
| **exactly 1.0** | **1,222,995** | **50.2%** |
| **zero** | **900,840** | **37.0%** |
| 0.5–0.99 | 255,927 | 10.5% |
| < 0.5 | 54,475 | 2.2% |
| > 1 | 1,124 | 0.0% |

87% of finished contracts sit at one of two exact points. Only 12.7% show partial execution.

### Q-H · Is the zero a property of the contract or of the entity?

This is the query that decides whether Q4 is a metric or a mirage.

```sql
WITH por_ent AS (
  SELECT nit_entidad, COUNT(*) AS n, COUNTIF(valor_pagado = 0)/COUNT(*) AS pct_cero
  FROM `secop2-project.secop_staging.stg_contratos`
  WHERE estado_contrato IN ('Cerrado','Terminado')
  GROUP BY 1 HAVING n >= 50
)
SELECT COUNT(*) AS entidades,
       COUNTIF(pct_cero < 0.05) AS reportan_casi_todo,
       COUNTIF(pct_cero > 0.95) AS no_reportan_casi_nada,
       ROUND(AVG(pct_cero),3) AS media, ROUND(STDDEV(pct_cero),3) AS desv
FROM por_ent;
```

| entities (n≥50) | ~always report | ~never report | mean | **stddev** |
|---|---|---|---|---|
| 1,612 | 538 | 230 | 0.350 | **0.373** |

**A standard deviation of 0.373 on a 0–1 measure is enormous.** 48% of entities sit at one
extreme or the other. If the zeros were a property of contracts, every entity would hover near
the 0.35 mean. They do not.

**`valor_pagado = 0` is predominantly a fact about the entity, not about the contract.** A
straight execution-rate league table would rank entities by clerical diligence while labelling
the axis "execution." That is not a defensible chart, and a reviewer who asks "what does a zero
mean here?" would take about ten seconds to find it.

### Q-I · Coverage over time

```sql
SELECT EXTRACT(YEAR FROM fecha_de_firma) AS anio, COUNT(*) AS n,
       ROUND(COUNTIF(valor_pagado = 0)/COUNT(*),3) AS pct_cero
FROM `secop2-project.secop_staging.stg_contratos`
WHERE estado_contrato IN ('Cerrado','Terminado')
GROUP BY 1 ORDER BY 1;
```

| year | n | pct zero |
|---|---|---|
| 2015 | 8 | 1.000 |
| 2016 | 655 | 0.953 |
| 2017 | 10,099 | 0.694 |
| 2018 | 59,725 | 0.637 |
| 2019 | 60,698 | 0.560 |
| 2020 | 205,138 | 0.500 |
| 2021 | 340,696 | 0.434 |
| **2022** | 446,517 | **0.385** |
| 2023 | 446,137 | 0.351 |
| 2024 | 487,301 | 0.280 |
| 2025 | 360,832 | 0.274 |
| 2026 | 17,555 | 0.409 |

Monotonic improvement 2016→2025. That is SECOP II adoption, not corruption — the platform became
mandatory in stages and payment reporting was among the last fields to be enforced. 2026 rising
to 0.409 is a partial year: contracts signed in 2026 that already show `Cerrado` are
disproportionately short ones not yet through their payment cycle.

**Decision: scope Q4 to `fecha_de_firma >= 2022`.** Coverage above ~62% and 1,758,342 finished
contracts is plenty. Salvaging 2016–2019 means modelling a reporting-adoption curve, which is a
research project, not a dashboard.

### Q-J · The one that settled the exact-1.0 mass

Two competing explanations for 50.2% at exactly 1.0:

1. **Benign** — Colombian public contracting is 76% *contratación directa*, overwhelmingly
   *prestación de servicios*: fixed fee, fixed term, equal monthly instalments. Those genuinely
   close at exactly 100%. A spike at 1.0 is what correct data looks like for that type.
2. **Artefact** — `valor_pagado` gets closed out by copying `valor_del_contrato`.

They are distinguishable by contract type. If exact-1.0 concentrates in services while *obra*
and *suministro* show a real spread, the column is fine. If it dominates every type, it is fill.

```sql
SELECT tipo_de_contrato, COUNT(*) AS n,
       ROUND(COUNTIF(valor_pagado = 0)/COUNT(*),3) AS pct_cero,
       ROUND(COUNTIF(SAFE_DIVIDE(valor_pagado,valor_del_contrato) BETWEEN 0.99 AND 1.01)
             / NULLIF(COUNTIF(valor_pagado > 0),0),3) AS pct_exacto_1_de_los_pagados,
       ROUND(COUNTIF(SAFE_DIVIDE(valor_pagado,valor_del_contrato) BETWEEN 0.5 AND 0.98)
             / NULLIF(COUNTIF(valor_pagado > 0),0),3) AS pct_parcial
FROM `secop2-project.secop_staging.stg_contratos`
WHERE estado_contrato IN ('Cerrado','Terminado') AND fecha_de_firma >= '2022-01-01'
GROUP BY 1 HAVING n >= 1000 ORDER BY n DESC;
```

| tipo_de_contrato | n | pct zero | exact 1.0 (of paid) | partial 0.5–0.98 |
|---|---|---|---|---|
| Prestación de servicios | 1,565,830 | 0.311 | 0.812 | 0.142 |
| Otro | 50,866 | 0.530 | 0.594 | 0.302 |
| Decreto 092 de 2017 | 45,043 | 0.420 | 0.710 | 0.219 |
| Suministros | 38,466 | 0.377 | 0.813 | 0.137 |
| Compraventa | 27,910 | 0.360 | **0.960** | 0.028 |
| Arrendamiento de inmuebles | 10,905 | 0.490 | 0.802 | 0.141 |
| **Obra** | **10,679** | 0.403 | **0.794** | **0.161** |
| Consultoría | 2,445 | 0.411 | 0.860 | 0.106 |
| Seguros | 1,917 | 0.342 | 0.817 | 0.128 |
| Interventoría | 1,765 | 0.460 | 0.704 | 0.241 |
| **Comodato** | **1,533** | **0.999** | 1.000 | 0.000 |

**Verdict: the exact-1.0 mass is uniform across every type. Explanation 2 is confirmed —
alongside explanation 1, and they are not separable.**

- `Prestación de servicios` at 81.2% is plausible on its own. It is also 89% of the population,
  which is why it cannot settle anything by itself.
- **`Obra` at 79.4% is the evidence.** Public works settle through *actas de liquidación*, change
  orders and liquidated damages. Four in five closing at exactly the contracted figure, with only
  16.1% partial, is not how construction executes anywhere. Same for `Interventoría` (70.4%) and
  `Consultoría` (86.0%).
- **`Compraventa` at 96.0% is the control that proves the measure works.** You buy a thing, you
  pay the price. Exact-1.0 there is correct, and its 2.8% partial rate is the lowest in the table
  — the metric responds sensibly when the underlying reality really is binary.
- **`Comodato` at 99.9% zero is correct data.** A *comodato* is a gratuitous loan of an asset;
  there is no payment to report. It must be **excluded by definition** from Q4, never imputed.

Both mechanisms — genuine full execution and clerical close-out — are present in the same bucket
and nothing at row level distinguishes them. This is a hard limit of the source, and it is
stated as limitation 12 rather than filtered away.

**Process note worth keeping:** the first reaction on seeing `p50 = 1.000` was to declare a fill
artefact. That conclusion was correct-ish but was reached one query early, and the benign
explanation was strong enough that stating it first was a real error. The type breakdown is what
converted a plausible story into a supported one — and it also showed the story was *partly*
wrong, since services really do close at 100%. **Both hypotheses were partly right, which is
exactly the outcome you never get by reasoning and always get by querying.**

### Q4, respecified

Not "filter until the number looks reasonable." The coverage problem becomes the headline.

| | |
|---|---|
| **Metric 1 — reporting coverage** | share of an entity's finished contracts with `valor_pagado > 0` |
| **Metric 2 — execution rate** | median `valor_pagado / valor_del_contrato` **over that subset only**, with `n` displayed beside it |
| **Scope** | `estado_contrato IN ('Cerrado','Terminado')` **and** `fecha_de_firma >= '2022-01-01'` **and** `tipo_de_contrato <> 'Comodato'` **and** `valor_del_contrato > 0` |
| **Publication rule** | never publish metric 2 without metric 1 on the same view |
| **Caveat carried in the API response** | exact-1.0 concentration cannot separate genuine full execution from clerical close-out |

Why this is better than the original, in one line for the README: *an entity that closes 95% of
its contracts without recording a payment is a transparency finding in its own right, and it
fits the procurement-risk framing far better than an execution average that silently measures
the same thing while claiming not to.*

It also forces the dashboard to display its denominator, which is the single most common thing
missing from open-data dashboards.

### What this section cost and what it bought

Eight queries, a few hundred MB scanned, roughly an hour. It bought:

- A grain decision reversed before it was built into four models and a fact table.
- A key normalisation found before it silently split 456,014 contracts across duplicate
  dimension rows, where the `unique` test would have passed.
- A dashboard question redesigned before it shipped as a chart that measured the wrong thing.

Rebuilding `dim_entidad`, `fct_contratos` and the aggregate after discovering any of these
downstream would have cost a day each, and the Q4 problem would probably have been found by a
reviewer rather than by us. **Profiling is cheap exactly in proportion to how expensive the
mistake it prevents would have been.**

---

## 10B. Supplier pre-flight profiling — the round that proved the answer does not transfer

*Six queries against `stg_contratos`, run after staging was closed and before `dim_proveedor`
existed. Section 10 exists because a recommendation was written without counting a column. This
section exists because the obvious move — "do to `documento_proveedor` what we did to
`nit_entidad`" — turns out to be **wrong in every particular.***

### Why this round happened at all

Section 11 step 0 said: profile `documento_proveedor` before writing `dim_proveedor`, and
**decide its grain from its own numbers, not from the `dim_entidad` answer.** That instruction
was written defensively. It turned out to be the most valuable line in the section.

### S-A · Basic shape

```sql
SELECT COUNT(*) AS rows_total,
       COUNT(DISTINCT documento_proveedor) AS docs,
       COUNT(DISTINCT proveedor_adjudicado) AS names,
       COUNTIF(documento_proveedor IS NULL) AS null_doc,
       COUNTIF(TRIM(documento_proveedor) = '') AS empty_doc
FROM `secop2-project.secop_staging.stg_contratos`;
```

| rows_total | docs | names | null_doc | empty_doc |
|---|---|---|---|---|
| 5,457,149 | **1,201,660** | 1,199,820 | **0** | **0** |

Zero nulls, zero empties. **Third time this dataset has told that particular lie** — after
`valor_pagado = 0` and after `nit_entidad`'s zero nulls. S-F below shows what is hiding.

Note the scale change: 1.2M suppliers against 4,888 entities. Whatever we do here runs against
250× more distinct keys.

### S-B · Length distribution, with a non-numeric check

The non-numeric column was added specifically because it returned zero for `nit_entidad` and was
unlikely to here. It didn't.

| len | distinct IDs | contracts | non-numeric | examples |
|---|---|---|---|---|
| 1–5 | 113 | 382 | 35 | `X`, `.`, `NA`, `N/A`, `AAAAA`, `10,5%` |
| 6 | 1,540 | 6,290 | 4 | `UT-001`, `S45742` |
| 7 | 41,812 | 189,245 | 13 | `136,494`, `360817.`, `E423325` |
| **8** | **439,123** | **2,086,714** | 121 | `9399800.` |
| 9 | 93,272 | 744,005 | 937 | `5821513-8`, `XDD351246` |
| **10** | **623,135** | **2,409,102** | 839 | `40.941.427`, `87069499-5` |
| 11–13 | 2,311 | 20,701 | 1,724 | `1.038.139.025`, `1098609219-9` |
| 14+ | ~200 | ~500 | ~200 | emails, full names, `CONSORCIO …`, CNPJ, EIN |

~3,975 non-numeric IDs, 0.33%. Real but small.

### S-C · The query that settled the grain

```sql
SELECT CASE WHEN name_variants = 1  THEN '1'
            WHEN name_variants <= 3 THEN '2-3'
            WHEN name_variants <=10 THEN '4-10'
            ELSE '11+' END AS bucket,
       COUNT(*) AS docs, SUM(contracts) AS contracts
FROM (
  SELECT documento_proveedor,
         COUNT(DISTINCT proveedor_adjudicado) AS name_variants,
         COUNT(*) AS contracts
  FROM `secop2-project.secop_staging.stg_contratos`
  GROUP BY 1
) GROUP BY 1 ORDER BY 1;
```

| variants | supplier IDs | contracts |
|---|---|---|
| **1** | **1,199,494 — 99.82%** | **5,387,538 — 98.7%** |
| 2–3 | 2,095 | 43,149 |
| 4–10 | 51 | 6,319 |
| 11+ | 20 | 20,143 |

Both columns reconcile exactly to 1,201,660 and 5,457,149.

**Decision: one row per `documento_proveedor`.** The exact opposite of `dim_entidad`, decided by
one query.

**This is the methodological point of the whole section.** For entities, high name variance meant
*real distinct contracting units* and collapsing would have destroyed Q1 and Q2. Here, variance
is a rounding error, and the handful of multi-name IDs are mostly typos or an insurer appearing
alone and inside a *unión temporal*. **Identical symptom, opposite cause, opposite decision.**
Reasoning by analogy from the entity result would have produced a defensible-sounding wrong
answer — a 5,598-row entity dimension taught us "keep the variance," and applying that here gives
a supplier dimension with 1.2M rows and a composite key for no benefit at all.

*(The Q-B-style normalisation query was also run: 1,218,169 raw pairs → 1,217,739 normalised, so
case/punctuation collapses only 430 pairs. Consistent with the above — there is barely any
variance to explain in the first place.)*

### S-D · The reverse direction, and why the same number means the opposite thing

```sql
SELECT COUNT(*) AS names_spanning_multiple_docs FROM (
  SELECT proveedor_adjudicado FROM `secop2-project.secop_staging.stg_contratos`
  GROUP BY 1 HAVING COUNT(DISTINCT documento_proveedor) > 1);
```

→ **8,907.**

For entities, 28 names under multiple NITs was a warning sign that neither column was a clean
key. Here 8,907 is **expected and benign**: two different people can both be named
`JUAN CARLOS PÉREZ` with different *cédulas*. Recording it as a limitation would be wrong — it is
correct data.

**Same statistic, opposite reading, and the difference is entirely semantic.** Nothing in the
number tells you which case you are in; only knowing what the column *means* does.

### S-E · The column that was sitting there the whole time

After five queries of inference about what length-10 IDs are, we noticed `stg_contratos` already
extracts **`tipo_doc_proveedor`** from `payload.tipodocproveedor` — a field that labels every ID
directly.

```sql
SELECT tipo_doc_proveedor, LENGTH(documento_proveedor) AS len,
       COUNT(DISTINCT documento_proveedor) AS docs, COUNT(*) AS contracts
FROM `secop2-project.secop_staging.stg_contratos`
WHERE LENGTH(documento_proveedor) IN (8, 9, 10)
GROUP BY 1, 2 ORDER BY 1, 2;
```

| tipo | len 8 | len 9 | len 10 |
|---|---|---|---|
| **Cédula de Ciudadanía** | 434,975 | 2,896 | **607,309** |
| **NIT** | 3,665 | **89,080** | 14,966 |
| Cédula de Extranjería | 260 | 44 | 436 |
| Pasaporte | 44 | 128 | 9 |
| Otro / Tarjeta de Identidad / Registro Civil / permits | ~250 | ~1,160 | ~450 |

Clean separation: **len 9 → 95.5% NIT · len 10 → 97.5% cédula · len 8 → 99.1% cédula.**

**Decision: no truncation, anywhere on this column.**

The `nit_entidad` argument was "truncation is safe *by construction* — two values sharing nine
leading digits are the same entity." That argument depended entirely on every 10-character value
being a company NIT. Here 607,309 of them are people. Cédula `1010203040` and cédula
`1010203049` are two human beings; truncating both gives `101020304`. **The collision that was
impossible for entities is guaranteed here.**

And it fails even inside `tipo = 'NIT'`: a company NIT is 9 digits + DV, but a *natural person's*
NIT is their cédula + DV, so 8 or 10 digits + DV. No fixed base length, so no position-based rule
is safe.

**Process note.** This column was listed in section 9's transformation table from the day the
staging model was written. Six queries were spent inferring what it would have stated outright.
**Profile the columns you already have before designing experiments to infer what they say.**

### S-F · The sentinels

```sql
SELECT documento_proveedor, COUNT(*) AS contracts,
       COUNT(DISTINCT proveedor_adjudicado) AS names
FROM `secop2-project.secop_staging.stg_contratos`
WHERE REGEXP_CONTAINS(documento_proveedor, r'^0+$')
   OR UPPER(TRIM(documento_proveedor)) IN
      ('NO DEFINIDO','N/A','NA','N.A.','X','.','NIT','1','999999999','900000000','AAAAA')
GROUP BY 1 ORDER BY contracts DESC LIMIT 30;
```

| value | contracts | distinct names |
|---|---|---|
| **`No Definido`** | **14,915** | **13,693** |
| `000000000` | 138 | 76 |
| `0` | 79 | 53 |
| `0000000000` | 32 | 27 |
| `1` | 28 | 26 |
| `0000000`, `000000`, `000`, `00000000`, `0000`, `00`, `00000`, … | ~100 | ~90 |
| `N/A`, `NA`, `n/a`, `N/a`, `N.A.`, `X`, `x`, `.`, `NIT`, `AAAAA` | ~50 | ~45 |
| `999999999`, `900000000` | 27 | 24 |

**31 distinct placeholders, 15,385 contracts.** `No Definido` is 97% of it, and behind that one
key sit 13,693 different supplier names.

Two rules catch all of them — a regex for zero-runs of any length (they appear from `00` to
23 zeros) and an `UPPER(TRIM(...))` list for the text ones. The case-folding is load-bearing:
`N/A`, `n/a` and `N/a` all occur, and a plain `IN` list misses two of the three.

### What this round changed

| Question | `nit_entidad` answer | `documento_proveedor` answer |
|---|---|---|
| Grain | composite `(key, name)` | **one row per ID** |
| Truncate to a fixed length? | **yes**, safe by construction | **no**, guaranteed false merges |
| High name variance means… | real distinct units — **keep** | typos — **collapse** |
| Names spanning multiple IDs | 28 = warning sign | 8,907 = **normal** |
| Missing values | zero nulls, genuinely complete | zero nulls, **31 sentinels hiding 15,385 rows** |
| Keep a `_raw` audit column? | **yes** — truncation destroyed information | **no** — nulling a fake value destroys nothing |

Six rows, six opposite answers, on two columns that look alike and are both "the ID of the
organisation." **That table is the argument for profiling per column rather than per pattern,
and it is worth putting in front of an interviewer verbatim.**

---


## 10C. Building `dim_entidad` and `dim_proveedor` — what we did and why

*This section explains the two dimension tables we built, in plain language,
before `fct_contratos` connects everything together.*

### Why split one big table into two?

Before this step, everything lived in `stg_contratos` — one row per contract,
5,457,149 rows total. Every row repeated the full entity name and department,
even though the same entity signs thousands of contracts.

Example: `SENA - REGIONAL SANTANDER`, department `Santander`, sector
`Educación Nacional` — that exact text sits in the table **293,726 times**,
once per SENA contract.

Two problems with that:

1. **Waste.** The same words stored over and over.
2. **Drift.** If one row says `Santander` and another says `SANTANDER`,
   which one is correct? Nothing stops them from disagreeing.

The fix: split the data into two kinds of table.

- **Fact table** — things that *happened*. Contracts. Lots of rows.
  Has numbers you add up (`valor_del_contrato`).
- **Dimension table** — things that *are*. Entities, suppliers.
  Few rows. Has text you filter and group by (`departamento`, `sector`).

Simple rule: if a column goes inside `SUM()`, it belongs in the fact table.
If it goes after `GROUP BY`, it belongs in a dimension.

This shape — one fact table in the middle, dimension tables around it — is
called a **star schema**.

### What is a surrogate key, and why do we need one?

`dim_entidad`'s grain (what one row represents) is
`(nit_entidad, nombre_entidad)` together — not NIT alone, because one NIT
can cover many contracting units (the SENA has 82 regional offices under
one NIT).

To join a contract back to its entity, you'd normally need **two columns**:

```sql
on f.nit_entidad = d.nit_entidad
and f.nombre_entidad = d.nombre_entidad
```

That works, but you'd have to write it in every query, forever. Miss one
line and you silently get wrong results.

Instead we squash both columns into **one short code** — a hash:

```sql
to_hex(md5(concat(nit_entidad, '|', nombre_entidad))) as entidad_sk
```

`sk` = **surrogate key** — an artificial, made-up key that stands in for
the real composite key. Now the join is one line:

```sql
on f.entidad_sk = d.entidad_sk
```

**Why the `'|'` separator matters:** without it, `('123', '45')` and
`('12', '345')` both become the string `12345` and hash to the *same* code
— two different entities colliding into one key. The separator makes that
impossible.

### Building `dim_entidad`

**Step 1 — check before building.** Before collapsing 5.4M contract rows
down to ~5,600 entity rows, we had to check something: does one contracting
unit always report the same `departamento`, `ciudad`, and `sector` across
all its contracts? If it varies, picking just one value would silently hide
disagreement.

We ran a check and got: 
unidades: 5,598
con_varios_departamentos: 0
con_varias_ciudades: 0
con_varios_sectores: 0

Zero. Every one of the 5,598 contracting units has exactly one department,
one city, one sector across all its contracts. Safe to pick "any" value —
there's only ever one.

**Step 2 — group down to one row per unit**, using `ANY_VALUE()` for the
attributes we just proved are constant:

```sql
select
    nit_entidad,
    nombre_entidad,
    any_value(departamento) as departamento,
    any_value(ciudad)       as ciudad,
    any_value(sector)       as sector,
    any_value(orden)        as orden,
    any_value(rama)         as rama,
    count(*)                as contratos
from stg_contratos
group by 1, 2
```

`ANY_VALUE()` means "pick any value from the group, I don't care which."
Normally risky — here it's safe *only* because Step 1 proved every group
has just one value anyway.

**Step 3 — count how many units share a NIT.** We wanted each row to know:
"how many contracting units share my same NIT?" (SENA rows should say ~88,
a small mayor's office says 1.) This uses a **window function**:

```sql
count(*) over (partition by nit_entidad) as unidades_por_nit
```

`OVER (PARTITION BY nit_entidad)` means "look at all rows with my same
NIT." Unlike `GROUP BY`, a window function keeps every row — it just
attaches an extra column to each one instead of collapsing them.

**Step 4 — build the surrogate key and a clean display name:**

```sql
to_hex(md5(concat(nit_entidad, '|', nombre_entidad))) as entidad_sk,
trim(regexp_replace(nombre_entidad, r'^[\.\s]+|[\*/\.\s]+$', '')) as nombre_entidad_display
```

The regex strips junk we saw during profiling — leading dots
(`.SECRETARÍA DISTRITAL DE SALUD.`), trailing `*`, `**`, `//`.

**Important: the key uses the raw `nombre_entidad`, never the cleaned
display version.** If the cleanup rule ever changes, a key built from the
cleaned name would change too — and every fact row pointing at the old key
would suddenly point at nothing. Building the key from the untouched raw
value means it never moves, even if the display logic improves later.

**No partitioning or clustering on this table.** `stg_contratos` is
partitioned by month because it has 5.4M rows — partitioning helps BigQuery
skip data it doesn't need to read. `dim_entidad` has 5,598 rows and the
whole table is under 1 MB. Partitioning something that small adds overhead
for zero benefit.

**Result: 5,598 rows exactly, matching the pre-build check. `dbt build`
passed — PASS=5 (1 model + 4 tests: `unique` and `not_null` on
`entidad_sk`, `not_null` on `nit_entidad` and `nombre_entidad`).**

### Building `dim_proveedor` — and why it's NOT the same recipe

Section 10B already proved suppliers behave the opposite way from entities:

| | `dim_entidad` | `dim_proveedor` |
|---|---|---|
| Grain | composite `(nit, nombre)` | one row per ID alone |
| Name variance | real — keep it | mostly typos — collapse it |
| Truncate the ID? | yes, safe | **no — merges real people** |
| Missing values | none | 15,385 nulled placeholders |

**Step 1 — pick one name per ID, using `ROW_NUMBER()` instead of
`ANY_VALUE()`.** For entities we *proved* every attribute was constant
per group, so grabbing "any" value was safe. For suppliers we never proved
that — 99.82% of IDs have one name, but the other 0.18% genuinely have
several. So instead of grabbing an arbitrary one, we **rank** them and keep
the winner:

```sql
row_number() over (
    partition by documento_proveedor
    order by contratos desc, proveedor_adjudicado
) as rn
```

This ranks every (ID, name) combination by how many contracts it appears
on, most-used first. Filtering `where rn = 1` keeps only the top-ranked
name per ID — the one used most often. Where an ID only ever had one name,
that name automatically wins by default.

**Step 2 — the unknown member.** This is the new idea. 15,385 contracts
have `documento_proveedor = NULL` (we nulled the placeholder IDs like
`No Definido` back in staging). The problem: a `JOIN` never matches on
`NULL` — not even `NULL` to `NULL`. So those 15,385 contracts would
silently vanish from any report that joins fact to `dim_proveedor`. No
error, just a smaller number than reality.

The fix: create **one fake row** with a fixed key, and point every
NULL-ID contract at that row instead of leaving it NULL:

```sql
select
    to_hex(md5('UNKNOWN_SUPPLIER')) as proveedor_sk,
    cast(null as string) as documento_proveedor,
    'Unknown Supplier'   as proveedor_display,
    ...
```

Now those 15,385 contracts show up as a visible line item —
`"Unknown Supplier — 15,385 contracts"` — instead of quietly disappearing.
A finding you can put on the dashboard beats a wrong number nobody catches.

**Step 3 — stack the real suppliers and the unknown row together:**

```sql
select * from real_suppliers
union all
select * from unknown
```

`UNION ALL` just stacks rows with no deduplication check — faster than
plain `UNION`, and safe here because the two sets can never produce an
identical row (different `proveedor_sk` values guarantee that).

**No truncation anywhere on `documento_proveedor`.** Section 10B proved
length-10 IDs are 97.5% *cédulas* (personal IDs). Two different people —
cédula `1010203040` and cédula `1010203049` — would truncate to the same
9-digit prefix and collide. That's the exact collision `nit_entidad`
truncation was *safe from*, by construction. It does not transfer here.

**Result: 1,201,630 rows exactly (1,201,629 real suppliers + 1 unknown
member). `dbt build` passed — PASS=4 (1 model + 3 tests: `unique` and
`not_null` on `proveedor_sk`, `not_null` on `proveedor_display`).**

### The one-sentence summary of this whole section

Two tables that look like the same kind of thing — "the ID of an
organisation" — needed opposite treatment on almost every decision, and
the only way to know which treatment was right was to profile each one
separately instead of copying the first recipe onto the second.

## 10D. Building `fct_contratos` and `agg_entidad_modalidad`

*The fact table and the aggregate, built after both dimensions. The most valuable thing this
round produced was not a model — it was the discovery that the project's headline statistic
had been wrong in this document from the start.*

### The refactor that came first — surrogate keys move into macros

`dim_entidad` and `dim_proveedor` each contained their key formula written inline. The fact
table needs the **identical** expression: one character of drift and the join matches nothing,
producing 5.4M orphan rows.

Two copies of a rule that must never disagree is a defect waiting for a schedule. Fixed with
`macros/surrogate_keys.sql`:

```sql
{% macro entidad_sk(nit, nombre) %}
    to_hex(md5(concat({{ nit }}, '|', {{ nombre }})))
{% endmacro %}


{% macro proveedor_sk_desconocido() %}
    to_hex(md5('UNKNOWN_SUPPLIER'))
{% endmacro %}


{% macro proveedor_sk(documento) %}
    coalesce(
        to_hex(md5({{ documento }})),
        {{ proveedor_sk_desconocido() }}
    )
{% endmacro %}
```

Three things worth keeping about this:

- **`proveedor_sk` calls `proveedor_sk_desconocido`** rather than repeating the string. The
  literal `'UNKNOWN_SUPPLIER'` now appears exactly once in the entire project.
- **The `coalesce` is the unknown-member mechanism.** `md5(NULL)` returns `NULL` in BigQuery,
  so any contract whose placeholder ID was nulled in staging falls through to the fixed hash
  and lands on the unknown dimension row. In `dim_proveedor` the `coalesce` never fires — that
  CTE already excludes nulls. It does all its work in the fact.
- **dbt loads every `.sql` under `macros/` automatically.** No registration. The filename is
  organisational only.

Both dimensions were rebuilt through the macros and returned **identical row counts**
(5,598 and 1,201,630). That equality is the whole verification: it proves the macro generates
byte-identical SQL to what it replaced, checked *before* 5.4M fact rows were keyed off it.

### `fct_contratos` — configuration and the reasoning

```sql
{{ config(
    materialized = 'table',
    partition_by = {
        'field': 'fecha_de_firma',
        'data_type': 'date',
        'granularity': 'month'
    },
    cluster_by = ['entidad_sk', 'modalidad_contratacion', 'departamento']
) }}
```

**Clustering changed from what section 11 originally specified.** That table said
`departamento, tipo_de_contrato, nombre_entidad`, which was copied from the staging config and
written before `entidad_sk` existed. Clustering on a 60-character entity name when an 8-byte
hash identifies the same thing is waste.

BigQuery clustering is **prefix-ordered** — the first column prunes hardest. `entidad_sk` leads
because the fact table's live queries are single-entity drill-downs (Q2). The league-table
queries hit the aggregate instead. **The trade-off:** if that assumption inverts, reordering
requires a full rebuild.

**Materialisation: full rebuild, measured not assumed.**

| Query | Bytes |
|---|---|
| Fact table full rebuild | **1.3 GiB** |
| × ~30 daily runs | ~39 GiB/month |
| Against the 1 TB monthly free tier | **~4%** |

`insert_overwrite` would save a fraction of that and introduce the partial-partition
replacement risk documented in section 9. Rejected on arithmetic.

*README line:* "Incremental materialisation on the fact table was measured, not assumed — a
full rebuild scans 1.3 GiB, roughly 4% of the monthly free tier at daily cadence. The
complexity was rejected because the arithmetic did not justify it."

### What the fact carries, and what it deliberately does not

| Included | Why |
|---|---|
| `id_contrato` | Degenerate dimension — a natural key with nothing else to say about it |
| `entidad_sk`, `proveedor_sk` | FKs, built through the macros |
| `fecha_de_firma`, `fecha_inicio`, `fecha_fin` | Dates |
| `valor_del_contrato`, `valor_pagado` | The only columns that belong inside `SUM()` |
| `modalidad_contratacion`, `tipo_de_contrato`, `estado_contrato`, `origen_recursos`, `destino_gasto`, `es_pyme` | Contract-level attributes — they describe the contract, not the entity or supplier |
| `departamento` | **Deliberate denormalisation.** Also lives in `dim_entidad`. Duplicated purely so it can be a clustering column without a join |
| `es_contratacion_directa`, `es_finalizado`, `modalidad_grupo` | Locked business definitions |
| `ingestion_date`, `extracted_at` | Lineage |

| Excluded | Why |
|---|---|
| `objeto_del_contrato` | Free text, the widest column in the dataset. Every query touching the fact would pay for it |
| `url_proceso`, `valor_facturado`, `saldo_cdp` | Not used by any of Q1–Q4 |
| All entity and supplier attributes | They live in the dimensions |
| **Any ratio** | See below |

**`es_pyme` moved from the dimension to the fact.** Section 11 originally listed it as a
`dim_proveedor` column. It is published per contract and was never verified constant per
supplier — the exact trap section 10 identified for `departamento` on the entity side. An
unverified varying attribute in a dimension is a silent lie; in the fact it is simply a
property of the contract.

**No stored ratio, deliberately.** `valor_pagado / valor_del_contrato` is not in the table.
**Ratios are not additive** — you cannot `SUM()` or `AVG()` them across rows and get a correct
answer. Fact tables store the numerator and the denominator; the ratio is computed at the
moment of aggregation, over the right group. Storing it invites an `AVG()` that produces a
plausible wrong number.

**Why the boolean flags are stored but derived date parts are not.** `EXTRACT(YEAR FROM ...)`
has no definitional ambiguity — nobody can typo it into a different meaning, and computing it
at query time costs no scanned bytes. `modalidad_contratacion = 'Contratación directa'` is a
different animal: an accented Spanish string compared in the aggregate, the API and any ad-hoc
query. Store the flag to **lock the definition**, not to save compute.

### The finding: direct contracting was split across two labels

The definition was pulled into `dbt_project.yml` as a var so it would exist in one place:

```yaml
vars:
  modalidades_directas:
    - 'Contratación directa'
    - 'Contratación Directa (con ofertas)'
  estados_finalizados: ['Cerrado', 'Terminado']
```

The second entry is why this section matters. Grouping the raw column produced sixteen labels:

| modalidad_contratacion | contratos |
|---|---|
| Contratación directa | 4,199,727 |
| Contratación régimen especial | 704,628 |
| Mínima cuantía | 297,530 |
| **Contratación Directa (con ofertas)** | **70,496** |
| Selección Abreviada de Menor Cuantía | 54,975 |
| Selección abreviada subasta inversa | 46,233 |
| Contratación régimen especial (con ofertas) | 41,992 |
| Concurso de méritos abierto | 15,014 |
| Licitación pública | 14,028 |
| Licitación pública Obra Publica | 8,272 |
| No Definido | 1,385 |
| Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes | 1,186 |
| Licitación Pública Acuerdo Marco de Precios | 1,180 |
| Enajenación de bienes con sobre cerrado | 272 |
| Enajenación de bienes con subasta | 222 |
| Concurso de méritos con precalificación | 9 |

Rows 1 and 4 are both direct contracting, differing by capitalisation and a parenthetical.
Rows 9, 10 and 13 are all *licitación pública*. Row 12 is *selección abreviada* with the
accents stripped.

**The var did not prevent this.** A var protects against typing the same string inconsistently
across files. It offers nothing against not knowing how many strings there are. **The only
thing that finds a split category is grouping the raw column and reading all of it** — which
is the same lesson as section 10, arriving from a new direction.

### `modalidad_grupo` — sixteen labels into seven buckets

A `CASE` in the fact assigns every contract to a group. `Enajenación de bienes` (494 rows) is
routed to `Otra` on purpose: it is asset *disposal*, not procurement, and too small to justify
its own bucket.

| modalidad_grupo | contratos | share |
|---|---|---|
| **Directa** | **4,270,223** | **78.3%** |
| Régimen especial | 746,620 | 13.7% |
| Mínima cuantía | 297,530 | 5.5% |
| Selección abreviada | 102,394 | 1.9% |
| Competitiva abierta | 38,503 | 0.71% |
| No definido | 1,385 | 0.03% |
| Otra | 494 | 0.01% |
| **Total** | **5,457,149** | |

**`modalidad_contratacion` is kept in the model alongside the group.** Never delete the column
a derived column was built from — the raw label is what lets a reviewer audit the grouping.

**The verification that made this trustworthy:** a query returning `COUNT(*)` and
`COUNTIF(es_contratacion_directa)` per group. Every non-`Directa` group returned **0** directs,
and `Directa` returned its own full count. Two independently written pieces of logic — a
boolean `IN` and a `CASE` — partitioning the data identically is real evidence; if either were
wrong it would surface immediately.

### Fact table tests — 8, all wired

| Test | Column / scope | Severity |
|---|---|---|
| `unique`, `not_null` | `id_contrato` | error |
| `not_null` + `relationships` → `dim_entidad` | `entidad_sk` | error |
| `not_null` + `relationships` → `dim_proveedor` | `proveedor_sk` | error |
| `not_null` | `fecha_de_firma` | error |
| `accepted_values` (7 groups) | `modalidad_grupo` | **warn** |
| `dbt_utils.expression_is_true` `valor_pagado <= valor_del_contrato * 1.5` | model-level | **warn** |
| `assert_fct_reconciles_to_staging` | singular | error |

**The overpayment test must be `warn`** — 414 rows are known to break it, and they are real
overpayments in the source. An `error` means a build that fails forever on a condition already
understood, which trains you to ignore your own pipeline.

**A subtlety worth knowing:** `valor_del_contrato` is `NULL` for the 40,858 zero-value
contracts. `dbt_utils.expression_is_true` compiles to `where not (expression)`, and
`not NULL` is `NULL`, which is not returned. **Those 40,858 rows silently pass without being
checked.** Acceptable, since they are tracked separately — but "the test passed" and "the test
examined every row" are different statements.

**`accepted_values` on `modalidad_grupo` is load-bearing, not decorative.** If the publisher
adds `Contratación Directa (nueva modalidad)` next year, the `CASE` routes it to `Otra` and
this test is the only thing that will say so.

### Partition verification — 132, not 134

The console's *Storage info* panel showed `Number of partitions: 0` alongside `0 B` for every
physical byte metric. That panel is computed asynchronously and lags table creation by up to
~90 minutes. **Ask the metadata instead:**

```sql
SELECT COUNT(*) particiones, MIN(partition_id) desde, MAX(partition_id) hasta
FROM `secop2-project.secop_marts.INFORMATION_SCHEMA.PARTITIONS`
WHERE table_name = 'fct_contratos';
```

→ **132 partitions, `201506` → `202607`.** June 2015 to July 2026 inclusive is 134 months, so
two are missing. Found with a left anti-join against a generated date array:

```sql
WITH meses AS (
  SELECT mes FROM UNNEST(GENERATE_DATE_ARRAY('2015-06-01','2026-07-01', INTERVAL 1 MONTH)) mes
)
SELECT FORMAT_DATE('%Y-%m', m.mes) AS mes_vacio
FROM meses m
LEFT JOIN `secop2-project.secop_marts.fct_contratos` f
  ON DATE_TRUNC(f.fecha_de_firma, MONTH) = m.mes
WHERE f.id_contrato IS NULL
GROUP BY 1 ORDER BY 1;
```

→ **`2015-08` and `2015-10`.** Benign: SECOP II went live mid-2015 and adoption was voluntary
and phased. Two blank months in the first five, none afterwards, is an adoption curve.

You cannot `GROUP BY` something that is not there, so gap-finding always requires manufacturing
the complete list first and subtracting. **Limitation to state:** *"The fact table holds 132
monthly partitions across a 134-month span; August and October 2015 contain no signed
contracts, consistent with SECOP II's phased rollout."*

### Partition pruning, measured

| Query | Bytes | |
|---|---|---|
| `SUM(valor_del_contrato)`, whole table | 86.7 MB | baseline |
| Same, `WHERE fecha_de_firma` in 2024 | **22.7 MB** | **3.8× less** |
| Same + `AND entidad_sk = (subquery)` | 55.2 MB | *higher* |

The third row looks like clustering made things worse. It did not. **Dry-run bytes =
(columns read) × (partitions read).** Query 3 reads the same 2024 partitions but adds a second
column, `entidad_sk`, a 32-character hex string much wider than a `NUMERIC`. 22.7 MB of values
plus ~32 MB of keys ≈ 55 MB. The arithmetic closes.

**Clustering prunes at runtime, after the query starts. A dry run plans without executing, so
clustering can never appear in these numbers.** This regularly leads people to conclude
clustering is broken; it is invisible to the tool they are measuring with, which is a different
thing.

---

### `agg_entidad_modalidad` — and why one aggregate cannot serve four questions

Section 11 originally specified a single aggregate for all of Q1–Q4. **That is not physically
possible:**

| Question | Where it must live | Why |
|---|---|---|
| Q1 direct-contracting rate | `agg_entidad_modalidad` | Entity × year × modality is exactly its grain |
| Q3 end-of-year rush | `agg_entidad_modalidad` | Carried as two extra measures, not extra grain |
| Q2 supplier concentration | **live against `fct_contratos`** | Needs supplier grain. 5,598 entities × 1.2M suppliers is larger than the fact table itself. It is a single-entity drill-down — precisely what clustering on `entidad_sk` was built for |
| Q4 execution rate | **its own aggregate, later** | Needs a **median**, and medians do not roll up. The median of 2023 and the median of 2024 cannot be combined into the median of both. It must be computed at the exact grain it is published at |

That last row is the transferable one: **any non-additive measure has to be aggregated at
publication grain or not at all.** Counts and sums roll up; medians, percentiles and distinct
counts do not.

### The model

```sql
{{ config(materialized='table') }}
```

No partitioning, no clustering — ~55,400 rows. Same reasoning as `dim_entidad`: pruning
machinery on a table this small is pure overhead.

Grain: **entity × year × modality group**, enforced by
`dbt_utils.unique_combination_of_columns`.

Measures stored:

| Column | Purpose |
|---|---|
| `contratos`, `valor_total` | Q1 numerators |
| `contratos_sin_valor` | **The denominator made visible.** `SUM()` skips NULLs silently, and 40,858 contracts have a nulled zero value. Without this you cannot distinguish a small total from an unreported one |
| `contratos_nov_dic`, `valor_nov_dic` | Q3, as two measures rather than adding month to the grain — which would multiply rows ~12× to answer a question about two months |
| `proveedores` | Entity size, context for Q2. Concentration without size is meaningless |
| `contratos_anio`, `valor_anio` | Entity-year totals, via window function |

**No rate columns**, for the same reason the fact stores none.

### The window function, and why it is the right tool here

```sql
sum(contratos) over (partition by entidad_sk, anio) as contratos_anio
```

`GROUP BY` **collapses** rows. `OVER (PARTITION BY ...)` **keeps** every row and attaches a
number to it: *for this row, look at every row sharing my entity and my year, sum their
`contratos`, write the answer beside me.*

So the SENA's 2024 `Directa` row carries both its own count and its entity-year total. Q1 then
becomes one division on one row:

```sql
SELECT entidad_sk, contratos / contratos_anio AS tasa_directa
FROM `secop2-project.secop_marts.agg_entidad_modalidad`
WHERE modalidad_grupo = 'Directa' AND anio = 2024
```

No self-join, no correlated subquery. **And the denominator survives the `WHERE`** — it was
computed before the filter applied, so filtering to one row leaves it correct. A `GROUP BY`
approach would have needed a second pass over the same data.

### Two BigQuery behaviours that are commonly misremembered

- **`COUNT(DISTINCT)` in standard SQL is exact.** The belief that it approximates is a legacy
  SQL memory. The approximate version has to be requested by name: `APPROX_COUNT_DISTINCT`.
- **`SUM()` skips NULLs** rather than returning NULL. Convenient, and exactly why
  `contratos_sin_valor` exists — otherwise 40,858 contracts vanish from the arithmetic without
  leaving a trace.

### The cost result — what the model exists to earn

| Query | Bytes | Accuracy |
|---|---|---|
| Q1 against `fct_contratos` | ~86.7 MB | UPPER_BOUND |
| Q1 against `agg_entidad_modalidad` | **3.94 MB** | **PRECISE** |

**~21× reduction on every dashboard page load.**

Note `PRECISE` rather than `UPPER_BOUND`: on an unpartitioned table BigQuery knows exactly what
it will read before running. The uncertainty in the fact table's estimates was unresolved
partition pruning.

Also note the `WHERE` clause in that query prunes **nothing** — the table is unpartitioned, so
BigQuery reads all 55,400 rows of the selected columns and filters afterwards. It costs nothing
and saves nothing. The savings come entirely from the table being 55,400 rows instead of
5.46 million.

*README line:* "Q1's direct-contracting rate scans 3.9 MB against the pre-aggregated table
versus 87 MB against the fact table — a 21× reduction on every dashboard page load, verified by
dry run."

### The reconciliation test

`tests/assert_agg_reconciles_to_fct.sql` compares **both** row counts and total value between
fact and aggregate. Checking both matters: a filter that drops rows shows up in the count, but
a `CASE` with a missing branch can preserve the count while nulling values. One check catches
one failure mode.

Passed on first run — every contract and every peso accounted for.

### Two YAML failures worth recording, because both were silent

Twice during this round a test **disappeared** from the run without any error.

1. Restructuring `schema.yml` dropped the model-level `data_tests:` block from
   `fct_contratos`. The build went from `WARN=1` to `WARN=0` and looked like an improvement.
   It was not — the 414 rows were still there, we had just stopped looking at them.
2. A **duplicate `data_tests:` key** inside the `agg_entidad_modalidad` block. YAML does not
   merge duplicate keys; **the last one silently wins.** The grain test was discarded before
   dbt parsed it, and the overpayment test ran against a table with no `valor_pagado` column.

**SQL errors are loud — BigQuery refuses to run. YAML errors are quiet.** A duplicate key
overwrites and dbt cheerfully builds a project with fewer tests than were written.

**The habit that catches it:** `dbt build` prints `Found N models, M data tests` on every run.
Add two tests, that number must rise by exactly two. It is a free checksum on your own config,
printed at the top of every run, and it is the only thing that reliably catches a vanished
test.

Indentation is the other half: a test under `columns:` runs against one column; a test at model
level (same indent as `columns:`) runs against the table and can reference several columns —
which the overpayment test must, since it compares two.

### Final state of the marts

```
stg_contratos  5,457,149
   ├── dim_entidad             5,598
   ├── dim_proveedor       1,201,630
   ├── fct_contratos       5,457,149   (132 monthly partitions)
   └── agg_entidad_modalidad  ~55,400
```

`dbt build` from clean: **PASS=42, WARN=1, ERROR=0** — 5 models, 38 data tests, 56.58 s,
~7.6 GiB. Referential integrity tested in both directions; two reconciliation tests proving no
rows and no pesos were lost at either boundary.

### Still open

- **`dim_proveedor`'s unknown member hardcodes `nombres_por_documento = 0`.** The true value is
  **13,693** — the count of distinct supplier names hiding behind `No Definido`. Zero is an
  invented number. Fold the fix in on the next rebuild of that model.
- **`agg_entidad_modalidad`'s exact row count has not been recorded** — dbt reports the rounded
  `55.4k`. Run `SELECT COUNT(*)` and write the exact figure into this section before the README
  screenshots.
- **Q4's aggregate is not built.** Needs its own model at entity grain, scoped to
  `estado_contrato IN ('Cerrado','Terminado')`, `fecha_de_firma >= '2022-01-01'`,
  `tipo_de_contrato <> 'Comodato'`, `valor_del_contrato > 0`, publishing coverage and median
  execution rate together with `n`. **Three tests belong to it and are not yet written:**
  `accepted_range` 0–1.5 on the execution rate (error), a singular test excluding the 713
  pre-signature-status rows (error), and a singular test asserting the coverage denominator is
  non-zero (error) — a coverage metric computed over zero rows must fail loudly rather than
  render as 0%.

---

## 10E. `agg_entidad_ejecucion` — the Q4 mart, and why it could not be folded into the other one
 
*Built after `agg_entidad_modalidad`, and only after a reader noticed the handoff document
claimed the marts were finished while listing this model as missing.*
 
### Why Q4 needs a second aggregate
 
The obvious move is to serve all four questions from `agg_entidad_modalidad`. It cannot be
done, and the reason is visible in that model's own SQL: **it never selects `valor_pagado`.**
Q4 is entirely about `valor_pagado`, so the column would have to be added — and adding it is
not enough.
 
| | `agg_entidad_modalidad` | `agg_entidad_ejecucion` |
|---|---|---|
| Grain | entity × year × modality group | **entity only** |
| Measures | counts and sums of `valor_del_contrato` | coverage count + **median** of `valor_pagado / valor_del_contrato` |
| Scope | everything | finished · 2022+ · no *Comodato* · `valor_del_contrato > 0` |
| Serves | Q1, Q3 | Q4 |
 
**The blocker is the median.** A median stored per (entity, year, modality) cannot be combined
into a median per entity — you cannot average medians, and you cannot sum them. Non-additive
measures have to be computed at exactly the grain they are published at. Counts and sums roll
up; medians, percentiles and distinct counts do not.
 
The scope filters are the second blocker. Q4's universe is a strict subset of the fact table
and every filter is a decision recorded in section 10:
 
| Filter | Why |
|---|---|
| `es_finalizado` | An in-progress contract legitimately shows low payment |
| `fecha_de_firma >= '2022-01-01'` | Before 2022, payment-reporting coverage is under ~62% and falling |
| `tipo_de_contrato != 'Comodato'` | A gratuitous asset loan has no payment by definition; 99.9% zero is correct data, not a gap |
| `valor_del_contrato > 0` | It is the denominator |
 
### The model
 
Two measures, no rates:
 
```sql
count(*)                          as contratos_finalizados,   -- the denominator
countif(valor_pagado > 0)         as contratos_con_pago,      -- metric 1 numerator
 
approx_quantiles(
    case when valor_pagado > 0
         then valor_pagado / valor_del_contrato
    end, 100
)[offset(50)]                     as ejecucion_mediana        -- metric 2
```
 
**The `CASE` is what restricts metric 2 to the reporting subset.** Contracts with no payment
recorded become `NULL`, and `APPROX_QUANTILES` ignores `NULL`s. Without it, the median would
be computed over a population that is 44% zeros and would measure paperwork, not execution —
the exact failure Q4 was respecified to avoid.
 
**No rate columns**, same rule as everywhere else. This one has a second benefit: the API
must touch both `contratos_con_pago` and `contratos_finalizados` to compute anything, which
makes it structurally awkward to publish metric 2 without metric 1.
 
**`valor_del_contrato > 0` rather than `is not null`.** Staging already nulled those 40,858
zeros, and `NULL > 0` evaluates to `NULL`, so both forms exclude the same rows. `> 0` is
written because it states the *intent* — "I need a usable denominator" — instead of the
mechanism.
 
**`APPROX_QUANTILES`, not `PERCENTILE_CONT`.** BigQuery's exact median is **analytic-only**:
it requires an `OVER()` clause and cannot be used with `GROUP BY`. Getting an exact per-entity
median would mean computing it as a window and then deduplicating to one row per entity.
`APPROX_QUANTILES` is an ordinary aggregate and drops straight in. **The trade-off:** with 100
buckets the error is bounded around 1%, and for entities with few contracts it is effectively
exact. On a metric whose own limitation says genuine execution and clerical close-out are not
separable at row level, 1% quantile error is not the weak link — but it belongs in the README
rather than being passed off as exact.
 
### Tests — 6
 
| Test | Column | Severity |
|---|---|---|
| `unique`, `not_null`, `relationships` → `dim_entidad` | `entidad_sk` | error |
| `not_null`, `dbt_utils.accepted_range` min 1 | `contratos_finalizados` | error |
| `dbt_utils.accepted_range` 0–1.5 | `ejecucion_mediana` | error |
 
**`ejecucion_mediana` deliberately has no `not_null`.** An entity that closed contracts and
recorded zero payments on all of them has no median, and `NULL` is the correct answer — 825
entities are in that position. A `not_null` test would fail on exactly the entities Q4 exists
to expose. `accepted_range` skips `NULL`s, so every row that does have a value is still
checked.
 
### Verified numbers, and the reconciliation
 
| | value |
|---|---|
| Entities in scope | **3,490** of 5,598 (62.3%) |
| Finished contracts in scope | **1,751,204** |
| Entities with no median (zero coverage) | **825** (23.6%) |
| Mean coverage per entity | **0.557** |
| Coverage per contract | **0.678** |
| Build | 3.5k rows, 400.7 MiB, 5.13 s |
 
The contract count reconciles exactly against numbers measured in section 10, before this
model existed:
 
````
1,758,342   finished contracts signed 2022+        (section 10, Q-I)
−   1,533   Comodato                                (section 10, Q-J)
=  1,756,809
−   5,605   zero-value contracts (nulled denominator)
=  1,751,204  ✓
````
 
Every excluded contract is accounted for by a filter chosen on purpose. That is the check
that proves the scope clause did what it was written to do, rather than something else that
happened to land nearby.
 
### Three findings, and one correction to a finding
 
**Finding 1 — Q4 can only speak for 62% of contracting units.** 3,490 of 5,598. The other
2,108 have no finished, non-*Comodato*, non-zero-value contract signed since 2022 — dormant
units, units whose contracts are all still running, units that predate the scope. Not a
defect, but **it has to be stated on the dashboard**, or a page saying "5,598 contracting
units" elsewhere invites the obvious question.
 
**Finding 2 — coverage rises steeply with entity size.** This is the confound the whole
question turns on:
 
| size | units | zero coverage | mean coverage |
|---|---|---|---|
| 1–9 finished contracts | 1,103 | **587 (53%)** | 0.375 |
| 10–49 | 581 | 122 (21%) | 0.512 |
| **50+** | **1,806** | **116 (6%)** | **0.683** |
 
825 = 587 + 122 + 116 ✓. Monotonic: 0.375 → 0.512 → 0.683.
 
**Finding 3 — the two averages disagree, and both are correct.** 0.557 per entity against
0.678 per contract. `AVG(coverage)` weights a unit with 12 contracts the same as one with
12,000; large entities report better and dominate the contract count. **Publish both:**
*"68% of finished contracts record a payment, but only 56% of contracting units do — coverage
rises steeply with entity size."* Either number alone tells a misleading story.
 
Note also that the 50+ bucket's 0.683 is almost identical to the per-contract 0.678. Those are
nearly the same measurement, not two independent pieces of evidence, because large entities
supply most of the contracts.
 
**The correction.** On first seeing 825, the immediate reading was *"one in four Colombian
contracting units closed contracts without recording what they paid"* — written as the Q4
headline before the size breakdown was run. It is overstated: **587 of the 825 have fewer than
10 finished contracts**, where a zero is one clerk rather than a pattern.
 
The defensible version is narrower and much harder to argue with: **116 contracting units
closed 50 or more contracts since 2022 without recording a single payment.**
 
This error is worth keeping because of when it happened. It is reading a headline number
without checking its denominator — the exact failure mode section 10 was written to document —
committed one message after writing about it.
 
### Publication decisions this settles
 
| Decision | Reasoning |
|---|---|
| **`min_contracts = 50` on the Q4 ranking endpoint**, defaulted server-side | Same threshold section 10 used for the entity stddev calculation, so one consistent definition of "enough contracts to say anything" applies across the project |
| **The threshold lives in the API, not the model** | It is a publication decision, not a fact about the data. The aggregate carries `contratos_finalizados` and lets the API filter — same rule as not storing rates |
| **Headline is the 116, not the 825** | Specific, checkable, and survives the size objection |
| **Both averages published together, always** | Neither is wrong; showing one alone is |
| **Scope stated on the page** | Q4 covers 3,490 of 5,598 units |
 
### Still open
 
Nothing in the dbt layer. All four dashboard questions have a model behind them.
 
Carried forward from 10D, still true and still small:
 
- `dim_proveedor`'s unknown member hardcodes `nombres_por_documento = 0`; the true value is
  **13,693**. Fix on the next rebuild of that model.
- `agg_entidad_modalidad.sql`'s header comment says `~200k rows`; it is **55,400**.

## 11. dbt work log — staging and marts, both complete

### Where the layer stands

**The dbt layer is complete.** Staging plus five marts, `dbt build` green from clean at
**PASS=49, WARN=1** (6 models + 44 data tests). All four dashboard questions are served.

**Authoritative status lives in section 10D and 10E under "Still open".** If this section
and those disagree, those win. Everything below here is a **record of how the layer was
built**, not a set of instructions — steps 0–6 are historical.
 
**Note on why this wording changed twice.** The previous version said "Nothing in this section
is outstanding" while section 10D listed the Q4 aggregate as unbuilt. Both could not be true.
A reader caught it. **The lesson is not "check your work" — it is that two locations stating
the same status is one location too many.** The fix is a single authoritative source and an
explicit pointer to it, which is what the wording above does.

### Step 0 — profile `documento_proveedor` · ✅ DONE

Full record in **section 10B**. The instruction to decide the supplier grain from its own numbers
rather than from the `dim_entidad` answer was the most valuable line in this section — every
answer came back opposite.

Settled:

- **Grain: one row per `documento_proveedor`.** 99.82% of IDs carry exactly one name.
- **No truncation.** Length 10 is 97.5% *cédulas*; `substr(x,1,9)` would merge different people.
- **Sentinels nulled in staging** — 31 placeholders, 15,385 contracts. Done.
- **`dim_proveedor` needs an unknown member** for those 15,385 rows.
- 8,907 names spanning multiple IDs is normal here, not a limitation.

### Step 1 — the staging NIT amendment · ✅ DONE

Full record in section 9 under "The NIT normalisation — DONE." Distinct `nit_entidad` went
4,888 → **4,759**, zero 10-character values remain, row count unchanged, `PASS=16`.

### Step 2 — the marts, in build order · ✅ DONE

Dimensions first, then the fact, then the aggregate. Built in this order; final shapes and the
places where these original specs were overruled are recorded in section 10D.

| Order | Model | Grain | Key notes |
|---|---|---|---|
| 1 | `dim_entidad` | **`(nit_entidad, nombre_entidad)`** — ~5,598 pairs, recount after the merges | Surrogate key = hash of both. Columns: `entidad_sk`, `nit_entidad`, `nit_entidad_raw`, `nombre_entidad`, `nombre_entidad_display` (junk-stripped), `departamento`, `ciudad`, `sector`, `orden`, `rama`, `unidades_por_nit`. `unique` + `not_null` on `entidad_sk` |
| 2 | `dim_proveedor` | **one row per `documento_proveedor`** — ~1,201,629 rows + 1 unknown member | Settled in 10B. Columns: `proveedor_sk`, `documento_proveedor`, `tipo_doc_proveedor`, `proveedor_adjudicado` (most frequent spelling), `nombres_por_documento`. **`es_pyme` was moved to the fact** — it is a per-contract attribute, never verified constant per supplier (see 10D). **Never join on `proveedor_adjudicado`** — free text. **Never truncate the ID** |
| 3 | `fct_contratos` | one row per contract (5,457,149) | Partitioned monthly on `fecha_de_firma`, clustered **`entidad_sk, modalidad_contratacion, departamento`** — the original spec here said `departamento, tipo_de_contrato, nombre_entidad`, which predated `entidad_sk` and was overruled in 10D. FKs to both dimensions, tested with `relationships` |
| 4 | `agg_entidad_modalidad` | entity × year × modality | Pre-aggregated so the API never scans the fact table |

**On `dim_entidad` attributes:** `departamento`, `ciudad` and `sector` are contract-level columns
in staging and are not guaranteed constant within an entity. Pick the modal value per group and
**add a column recording whether it was unanimous**, or you are hiding a second copy of the same
problem section 10 just solved. Do not silently `MAX()` an attribute that varies.

**On the surrogate key:** `to_hex(md5(concat(nit_entidad,'|',nombre_entidad)))`. The `'|'`
separator is not decorative — without it `('123','45')` and `('12','345')` hash identically.

### Step 3 — the four questions the marts must answer

Full specification in **section 12** (Q1–Q4). Summary:

1. **Direct-contracting rate by entity** — by count *and* by value; enforce a minimum contract count
2. **Supplier concentration** — top-supplier share of an entity's total value
3. **End-of-year spending rush** — November–December share of annual value
4. **Reporting coverage + execution rate** — **respecified**, see section 10 and section 12

Every trap listed under those questions becomes a dbt test or an explicit filter in the model,
not a note in the API layer.

### Step 4 — incremental · ✅ ANSWERED, AND THE ANSWER IS NO

Measured: a `fct_contratos` full rebuild scans **1.3 GiB**, ~4% of the monthly free tier at
daily cadence. `insert_overwrite` was rejected on arithmetic, not taste. Full record in
section 10D. `agg_entidad_modalidad` is also a full rebuild, at 536.4 MiB.

The correctness wrinkle that would have applied had the numbers gone the other way, kept
because it is the part people get wrong: staging is a **full rebuild containing all history**,
so an `insert_overwrite` fact model must carry an explicit `where fecha_de_firma >= ...` inside
the `is_incremental()` branch. Without it, dynamic partition overwrite replaces every partition
on every run and you have paid for the complexity while gaining nothing.

Process error worth keeping: the first dry run measured a 12-column sketch (1.06 GiB) rather
than the 18-column model actually built (1.3 GiB). **Dry-run the query you are going to build,
not an approximation of it.**

### Step 5 — mart tests · ✅ DONE

| Test | Where | Severity | Why |
|---|---|---|---|
| `unique` + `not_null` on the surrogate key | both dimensions | error | Grain integrity |
| `relationships` | `fct_contratos.entidad_sk` → `dim_entidad` | error | Orphaned fact row |
| `relationships` | `fct_contratos.proveedor_sk` → `dim_proveedor` | error | Same, supplier side |
| `unique` + `not_null` | `fct_contratos.id_contrato` | error | Grain integrity |
| `not_null` | `fct_contratos.fecha_de_firma` | error | Partition column |
| `accepted_values` (7 groups) | `fct_contratos.modalidad_grupo` | **warn** | A new source label falling into `Otra` |
| `dbt_utils.expression_is_true` | `fct_contratos` | **warn** | `valor_pagado <= valor_del_contrato*1.5` — **414 known rows trip this**, so it must be `warn` or the pipeline stops on day one |
| `dbt_utils.unique_combination_of_columns` | `agg_entidad_modalidad` | error | Three-column grain. `unique` only works on one column |
| `assert_fct_reconciles_to_staging` | singular | error | Same pattern as `assert_staging_reconciles_to_raw`. Still the most valuable test in the project |
| `assert_agg_reconciles_to_fct` | singular | error | Rows **and** total value, because a bad `CASE` can preserve the count while nulling values |

Severity reasoning in section 10D. Two tests were added beyond the original plan
(`accepted_values` on `modalidad_grupo`, and the composite-grain test on the aggregate).

**Three planned tests are NOT built** — they belong to the Q4 aggregate, which does not exist
yet: `accepted_range` 0–1.5 on the execution rate, a singular test excluding the 713
pre-signature-status rows, and a singular test asserting the coverage denominator is non-zero.
They are carried in the "Still open" list at the end of section 10D.

**Total across the project: 5 models, 38 data tests, one intentional warning.**

### Step 6 — documentation and lineage

```bash
uv run dbt docs generate
uv run dbt docs serve
```

Produces a browsable lineage graph from `secop_raw` through to the marts. **Screenshot it for
the README** — it is the single most legible artefact of the whole project for someone
skimming, and it takes two commands.

### Commands for the whole flow

```bash
cd ~/dev/secop2-elt/dbt
export DBT_PROFILES_DIR=$(pwd)

uv run dbt build                       # run + test, respecting dependency order
uv run dbt build --select marts        # just the marts and their tests
uv run dbt run --select +fct_contratos # the model and everything upstream of it
uv run dbt test --select fct_contratos
uv run dbt build --select fct_contratos agg_entidad_modalidad
```

`dbt build` is preferable to `dbt run && dbt test`: it interleaves them, so a model whose tests
fail does not have downstream models built on top of it.

### What comes next

**Airflow (step 5) — the live work.** Never used — DAGs, operators, scheduler, executors, XCom, sensors and
backfills all need explaining from zero. Local Docker Compose, not Composer. Airflow runs the
extractor and dbt as **containers** and holds no pipeline code itself.

**Then the dashboard (step 6).** FastAPI on Cloud Run reading `secop_marts` as
`sa-secop-dashboard`, Next.js on Vercel.

---

## 12. Project status and locked decisions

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
| Entity grain | **`(nit_entidad, nombre_entidad)`** — settled in section 10, do not relitigate |
| NIT key | **9 digits, DV truncated in staging** — settled in section 10 |
| Q4 | **Two metrics, 2022+, `Comodato` excluded** — settled in section 10 |
| Modality grouping | **`modalidad_grupo`, 7 buckets from 16 source labels** — settled in section 10D |
| Fact materialisation | **Full rebuild, 1.3 GiB measured.** Incremental rejected on arithmetic |
| Fact clustering | **`entidad_sk, modalidad_contratacion, departamento`** — settled in section 10D |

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
Directa                4,270,223   (78.3%)
Régimen especial         746,620   (13.7%)
Mínima cuantía           297,530    (5.5%)
Selección abreviada      102,394    (1.9%)
Competitiva abierta       38,503   (0.71%)  ← open tender + concurso de méritos
No definido                1,385   (0.03%)
Otra                         494   (0.01%)
```

**Over three quarters — 78.3% — of signed Colombian public contracts are awarded directly,
without competition. Fully open competitive procedures account for 0.71%; open public tender
alone (*licitación pública*, all three variants) is 0.43%.**

**The earlier figures published here — 76.2% and 0.3% — were wrong in two independent ways.**
The numerator missed `Contratación Directa (con ofertas)` (70,496 contracts) on the direct side,
and `Licitación pública Obra Publica` (8,272) plus `Licitación Pública Acuerdo Marco de Precios`
(1,180) on the tender side. The denominator was 5,869,822 raw rows, which includes 421,283
unsigned contracts and 309 duplicates — the dashboard's universe is **5,457,149 signed
contracts**. Both errors came from reading the top of a `GROUP BY` result instead of all of it.
Full sixteen-label table in section 10D.

Direct contracting is legal and often legitimate — professional
services, genuine urgency — but the *rate* is a standard procurement-integrity indicator and it
varies enormously between entities. That variation is what the dashboard exposes.

The angle is **procurement risk indicators**, not general spending statistics. Charts of "total
spend by department" are what every open-data portfolio project already does.

Framing note for an international audience: lead with the method ("procurement risk patterns
across 5.9M public contracts"), not the country.

**Note on entity counts in the copy:** say "~4,759 legal entities across ~5,598 contracting
units," not "6,425 entities." The 6,425 figure is the source-level name count including unsigned
contracts and pre-normalisation NITs. Getting your own headline number wrong is an avoidable way
to lose credibility in the first paragraph.

---

#### Q1 — Direct-contracting rate by entity

*Which contracting units compete for contracts, and which never do?*

| | |
|---|---|
| **Metric** | % of contracts, and % of total value, awarded via direct contracting (`es_contratacion_directa`, which covers **both** source labels) |
| **Grain** | contracting unit (`entidad_sk`), with roll-up to NIT available |
| **Columns** | `modalidad_grupo`, `es_contratacion_directa`, `entidad_sk`, `nombre_entidad`, `nit_entidad`, `departamento`, `fecha_de_firma`, `valor_del_contrato`. **Served from `agg_entidad_modalidad`, not the fact table** — 3.9 MB vs 87 MB per page load |
| **Endpoint** | `GET /api/entities/direct-rate?departamento=&year=&min_contracts=` |
| **Trap** | An entity with 3 contracts, all direct, shows 100%. Enforce a minimum contract count or the ranking is dominated by noise |
| **Trap** | Report rate by **value** as well as by count — a hundred small competitive contracts plus one huge direct one is a very different picture from the reverse |
| **Trap (new)** | **Compute at contracting-unit grain, not NIT.** Averaging the SENA's 82 regionals into one national figure erases the between-unit variance this question exists to measure. Offer the NIT roll-up as a secondary view, clearly labelled |

#### Q2 — Supplier concentration

*How much of an entity's spending goes to a single supplier?*

| | |
|---|---|
| **Metric** | Top-supplier share of a contracting unit's total contracted value |
| **Columns** | `documento_proveedor`, `proveedor_adjudicado`, `entidad_sk`, `valor_del_contrato` |
| **Endpoint** | `GET /api/entities/{entidad_sk}/suppliers` |
| **Trap** | Join on `documento_proveedor` (the ID), never on `proveedor_adjudicado` (free-text name, inconsistently spelled) |
| **Trap** | Concentration is only meaningful alongside entity size. A tiny entity with one supplier is normal |
| **Trap (new)** | **Denominator must be the contracting unit, not the NIT.** A supplier holding 60% of one regional office's spend falls to ~1% against a national denominator — the signal is destroyed by the wrong grain, not by the wrong maths |
| **Trap (new)** | Most suppliers on *prestación de servicios* are natural persons paid once. Concentration on a unit whose contracts are all individual consultants is structurally different from one buying goods. Consider reporting alongside contract-type mix |
| **Trap (new)** | **Exclude the unknown-supplier member and report the count.** 15,385 contracts carry a placeholder ID. Leaving it in makes "unknown" look like the largest supplier in the country |
| **Trap (new)** | **A supplier ID is not a company.** 97.5% of length-10 IDs are personal *cédulas*. A "top supplier" is often one consultant, not a firm — use `tipo_doc_proveedor` to label which, or the chart reads as corporate capture when it is individual hiring |
| **SQL note** | This is the `sum(...) over (partition by entidad_sk)` window pattern — supplier total beside entity total without a self-join. See section 9 |
| **v2** | Herfindahl index instead of top-1 share. Not v1 |

#### Q3 — End-of-year spending rush

*How much of the annual budget is committed in the final weeks?*

| | |
|---|---|
| **Metric** | Share of annual contracted value signed in November–December |
| **Columns** | `fecha_de_firma`, `valor_del_contrato`, `entidad_sk` |
| **Endpoint** | `GET /api/seasonality?year=&entity=` |
| **Note** | The Colombian fiscal year is the calendar year, so no offset needed |
| **Trap** | January is also inflated (contracts starting the new year). Compare against a monthly baseline, not a flat 1/12 |
| **Trap (new)** | Exclude the current partial year from any ranking, or 2026 appears anomalous purely because it is incomplete — the same artefact visible in the 2026 row of the Q-I coverage table |

#### Q4 — Reporting coverage and execution rate

*Which entities record what they paid — and among those that do, which systematically
under-execute?*

**Respecified in section 10. The original single-metric version is invalid** — the zero rate on
`valor_pagado` varies by entity with stddev 0.373, so a plain execution-rate ranking measures
reporting discipline while claiming to measure execution.

| | |
|---|---|
| **Metric 1** | **Reporting coverage** = share of a unit's finished contracts with `valor_pagado > 0` |
| **Metric 2** | **Execution rate** = median `valor_pagado / valor_del_contrato` over that subset only |
| **Scope** | `estado_contrato IN ('Cerrado','Terminado')` · `fecha_de_firma >= '2022-01-01'` · `tipo_de_contrato <> 'Comodato'` · `valor_del_contrato > 0` |
| **Columns** | `valor_del_contrato`, `valor_pagado`, `estado_contrato`, `tipo_de_contrato`, `entidad_sk`, `fecha_de_firma` |
| **Endpoint** | `GET /api/entities/execution-rate` — returns **both** metrics plus `n` |
| **Rule** | Never render metric 2 without metric 1 on the same view. Always show `n` |
| **Trap** | `valor_pagado` has **zero nulls and 48.7% zeros**. A `not_null` test passes and tells you nothing. The sentinel is the gap |
| **Trap** | Only meaningful for finished contracts — an in-progress contract legitimately shows low payment |
| **Trap** | Exclude `valor_del_contrato = 0` (40,858 rows) before dividing, and report the excluded count |
| **Trap** | 414 rows exceed 1.5× the contracted value. The overpayment test must be `warn`, not `error` |
| **Limitation to state in the UI** | 50.2% of finished contracts report exactly 1.0, and the concentration is uniform across contract types including *Obra*. Genuine full execution and clerical close-out are not separable at row level |

---

#### Model shape this implies

| Model | Grain | Notes |
|---|---|---|
| `fct_contratos` | one row per contract (5,457,149) | Deduplicated on `id_contrato`; partitioned monthly on `fecha_de_firma` (132 partitions); clustered `entidad_sk, modalidad_contratacion, departamento`; FKs to both dimensions |
| `dim_entidad` | **one row per contracting unit** (~5,598) | `entidad_sk` hash of `(nit_entidad, nombre_entidad)`; carries `unidades_por_nit` |
| `dim_proveedor` | **one row per `documento_proveedor`** (~1,201,629 + unknown member) | Settled in 10B: 99.82% of IDs carry one name. ID never truncated |
| `agg_entidad_modalidad` | contracting unit × year × modality group (~55,400) | Pre-aggregated so the API never scans the fact table. Serves **Q1 and Q3 only** — Q2 needs supplier grain and runs live against the fact; Q4 needs a median, which does not roll up, so it needs its own aggregate |

The aggregate table matters for cost: the dashboard hits BigQuery on every page load, and
letting it scan `fct_contratos` directly is how a free-tier project starts producing a bill.

---

#### Deliberately out of scope for v1

- Network analysis of entity–supplier relationships
- Any contract-level "risk score" (defensible scoring needs domain expertise we don't have)
- Text analysis of `objeto_del_contrato`
- Cross-referencing against sanctions or debarment lists
- Entity hierarchy as a modelled dimension (parent NIT → child unit self-join)
- Fuzzy identity resolution for the 28 names spanning multiple NITs
- Modelling the payment-reporting adoption curve to recover 2016–2021 for Q4

Each is genuinely interesting. Each is also a month of work that stops the project shipping.

### Topics to explain when we reach them

- **Airflow from scratch** — DAGs, operators, scheduler, executors (never used it)
- **SQL window functions and CTEs** — core patterns covered in section 9; extend for
  `sum() over (partition by)` in Q2 and any ranking needed in the aggregate

### Build order — status

```
1. terraform/        DONE — bucket, 4 datasets, 3 SAs, registry, secret
2. src/secop_elt/    DONE — extraction → GCS → BigQuery raw
3. Full backfill     DONE — 5,457,450 rows, drift = 0, one fingerprint
4. dbt/              DONE — staging + 4 marts. PASS=42 WARN=1, 38 tests
5. airflow/          NEXT  ← concepts get explained from scratch here
6. dashboard/        NOT STARTED  — it's the demo, not the engineering
```

*(The keyset empty-ID check that used to sit here as "outstanding" was answered in 12.8:
`total = non_null = 5,875,046`, zero empty IDs. Removed rather than left dangling.)*

---

## 13. Command log — every command we ran and why

### 13.0 Shell setup

These two variables are used by every Socrata query below. **They disappear when you close the
terminal** — re-export them at the start of each session.

```bash
export SOCRATA_APP_TOKEN=$(grep SOCRATA_APP_TOKEN .env | cut -d= -f2)
export T="X-App-Token: $SOCRATA_APP_TOKEN"
export B="https://www.datos.gov.co/resource/jbjy-vk9h.json"
echo "token length: ${#SOCRATA_APP_TOKEN}"   # if this prints 0, nothing below will work
```

If you see `curl: option : blank argument where content is expected`, it means `$T` is empty —
the `-H` flag got a blank header. Re-run the exports.

### 13.1 Project setup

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

### 13.2 How to read these queries (SoQL primer)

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

### 13.3 Schema discovery

```bash
uv run scripts/introspect_socrata.py --resource jbjy-vk9h
```
Hit three different metadata endpoints and merged them into one table.
**Why three:** the metadata endpoint declares what columns *should* exist; the data endpoint shows
what the API *actually* returns. They disagree, and the disagreement is information.

**Found:** 85 columns — 58 text, 19 number, 7 date, 1 URL. Three date columns declared in metadata
never appear in the data at all. The API's built-in profiling stats (`cachedContents`) came back
**completely empty**, which is why we had to run everything in 13.4 by hand.

### 13.4 Profiling — buying the stats the API wouldn't give us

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
→ Duplicates exist. Which triggered the follow-up in 13.5.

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

### 13.5 Follow-up investigation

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
→ departments **34**, sectors **26**, entity names **6,425**. Needed because the earlier query
capped at 25 rows. These numbers decided the clustering columns.

**Note the gap this left:** `count(distinct nit_entidad)` was never run here. That omission is
what section 10 had to go back and fix, and it is why a `dim_entidad` recommendation sat in this
document for weeks resting on a column nobody had counted.

### 13.6 Pagination tests — proving we can download it safely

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

### 13.7 The empty-ID check — answered

```bash
curl -sH "$T" --get "$B" --data-urlencode '$select=count(1) as total, count(id_contrato) as non_null'
```
Keyset pagination works by asking for rows *after* a given ID — and a filter like
`id_contrato > 'x'` **silently skips rows where the ID is empty**. If any existed they'd never be
downloaded and no error would fire.

→ `total = 5,875,046`, `non_null = 5,875,046`. **Zero empty IDs**, so keyset pagination is safe.

Both counts had to come from the *same* query — the dataset grows daily, so comparing today's
non-null count against a total measured on an earlier day proves nothing.

### 13.8 Terraform setup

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

### 13.9 Terraform resource phases

```bash
terraform fmt        # canonical formatting — run before every commit
terraform validate   # syntax and type checking, no API calls
terraform plan       # dry run: read reality, diff against config, print
terraform apply      # execute the diff
terraform plan       # <- run again. Should say "No changes."
```
That second `plan` is the lesson: config, state and live GCP all agree, so there is nothing to
do. This is why re-running is always safe.

```bash
# Drift experiment — change reality behind Terraform's back
gcloud storage buckets update "gs://secop2-project-secop-lake" --versioning
terraform plan     # shows ~ versioning enabled: true -> false
terraform apply    # puts it back
```
**Drift detection.** This is why manual console changes are discouraged on Terraform-managed
infrastructure — Terraform will undo them on the next apply.

```bash
terraform plan -out=tfplan
terraform apply tfplan
```
Applies exactly the reviewed plan instead of recomputing. Not needed interactively; **always**
used in CI, so a human approves a specific diff.

```bash
terraform state list
terraform state show google_storage_bucket.data_lake
bq ls --project_id=secop2-project
bq show --format=prettyjson secop2-project:secop_raw | grep -i expiration
```
Verification. → `defaultPartitionExpirationMs: 7776000000` = 90 × 24 × 60 × 60 × 1000.

```bash
gcloud projects get-iam-policy secop2-project \
  --flatten="bindings[].members" \
  --filter="bindings.members:sa-secop" \
  --format="table(bindings.role, bindings.members)"
```
Answers "what can these identities do **globally**?" → three lines, all `bigquery.jobUser`.
Everything else is scoped to a specific bucket, dataset or secret.

```bash
gcloud auth print-access-token \
  --impersonate-service-account=sa-secop-pipeline@secop2-project.iam.gserviceaccount.com
```
Mints a one-hour token as the pipeline account. **Proves no key file is needed.**

```bash
echo -n "$SOCRATA_APP_TOKEN" | gcloud secrets versions add socrata-app-token --data-file=-

gcloud secrets versions access latest --secret=socrata-app-token \
  --impersonate-service-account=sa-secop-pipeline@secop2-project.iam.gserviceaccount.com
```
The second command is the real test — it proves the *IAM binding* works, not just that you
personally have Owner access. `echo -n` avoids storing a trailing newline, which would make the
API reject the header with a confusing 403.

```bash
gcloud auth configure-docker us-central1-docker.pkg.dev
```
Writes a credential helper into `~/.docker/config.json` so `docker push` authenticates against
Artifact Registry. Needed at step 2.

### 13.10 dbt

```bash
cd ~/dev/secop2-elt/dbt
export DBT_PROFILES_DIR=$(pwd)      # else dbt looks in ~/.dbt/
```
Needed every session, same problem as the `$T` / `$B` exports. Belongs in a Makefile target
or `.envrc`.

```bash
uv sync
uv run dbt deps        # installs packages.yml -> dbt_packages/
uv run dbt debug       # config valid + OPENS A REAL CONNECTION
```
`dbt debug` is the one that proves impersonation works end to end: your ADC login → the
`serviceAccountTokenCreator` grant → a token as `sa-secop-dbt` → a live BigQuery call.

```bash
uv run dbt parse                          # compile only, catches Jinja/YAML errors fast
uv run dbt run --select stg_contratos     # build one model
uv run dbt test --select stg_contratos
uv run dbt test --select stg_contratos --store-failures
uv run dbt source freshness               # fails if raw has gone stale
uv run dbt build                          # run + test in dependency order
```

Latest full `dbt build` from clean, after the NIT amendment:

```
Found 15 data tests, 1 model, 1 source, 678 macros
1 of 16 OK created sql table model secop_staging.stg_contratos
        [CREATE TABLE (5.5m rows, 4.8 GiB processed) in 9.62s]
...
Done. PASS=16 WARN=0 ERROR=0 SKIP=0 NO-OP=0 REUSED=0 TOTAL=16   (25.15s)
```

Post-amendment verification, run separately:

```bash
bq query --use_legacy_sql=false --format=prettyjson \
"SELECT COUNT(*) AS rows_out,
        COUNT(DISTINCT nit_entidad_raw) AS nits_raw,
        COUNT(DISTINCT nit_entidad) AS nits_norm,
        COUNTIF(LENGTH(nit_entidad) = 10) AS still_ten,
        MIN(LENGTH(nit_entidad)) AS min_len
 FROM \`secop2-project.secop_staging.stg_contratos\`"
```
→ `5457149 / 4888 / 4759 / 0 / 7`. All five predicted before the run.

The two `unused configuration paths` warnings (`models.secop2.intermediate`,
`models.secop2.marts`) are expected while those directories are empty.

```bash
bq query --use_legacy_sql=false --format=prettyjson \
"SELECT COUNT(*) AS rows_out, COUNT(DISTINCT id_contrato) AS distinct_ids,
        MIN(fecha_de_firma) AS min_firma, MAX(fecha_de_firma) AS max_firma,
        COUNTIF(valor_del_contrato IS NULL) AS null_valor,
        COUNTIF(fecha_inicio IS NULL) AS null_inicio
 FROM \`secop2-project.secop_staging.stg_contratos\`"
```
Four assertions in one query: `rows_out == distinct_ids` proves the dedup worked; the row count
proves it dropped only duplicates; the date range proves no impossible dates reached the
partition column; a non-zero `null_inicio` proves the bad-date nulling actually fired.

### 13.11 Mart pre-flight profiling (BigQuery, against staging)

Full SQL and results are in **section 10**. Index of what each query answered:

| # | Question | Answer | Consequence |
|---|---|---|---|
| Q-A | How many distinct NITs vs names? | 4,888 / 5,563 / 0 nulls | Exposed that the grain recommendation had never counted NITs |
| Q-B | Is the name variance typographic? | 5,598 → 5,598, zero collapsed | Variance is semantic. Do not normalise names into the key |
| Q-C | What are the variants? | SENA 82, Bogotá 34, ICBF 32 | **Reversed the `dim_entidad` grain decision** |
| Q-D | Do names span multiple NITs? | 28 | Small; documented as a limitation |
| Q-E | Check-digit fragmentation? | 503 NITs, 129 with twins, **488/503 validate mod-11** | **New staging normalisation** |
| Q-F | `valor_pagado` health? | 0 nulls, 48.7% zeros, p50 contaminated | Sentinel value hides the gap from every null test |
| Q-G | Zeros by contract state? | Cerrado 34.2%, Terminado 43.0%; 87% at 0 or 1 | Killed the "still in progress" explanation; found 713 mis-stated rows |
| Q-H | Is the zero entity-driven? | 1,612 entities, **stddev 0.373** | **Invalidated Q4 as originally specified** |
| Q-I | Coverage over time? | 95.3% zero in 2016 → 27.4% in 2025 | **Scope Q4 to 2022+** |
| Q-J | Is exact-1.0 real or fill? | Uniform across types; Obra 79.4%; Comodato 99.9% zero | Both mechanisms present and inseparable → limitation 12; exclude `Comodato` |

Every one ran in seconds and scanned a few hundred MB at most — well inside the 20 GiB
`maximum_bytes_billed` ceiling. **Ten queries against a table you already built is the cheapest
insurance in the entire pipeline.**

### 13.12 Supplier pre-flight profiling (BigQuery, against staging)

Full SQL and results in **section 10B**. Index:

| # | Question | Answer | Consequence |
|---|---|---|---|
| S-A | Basic shape of `documento_proveedor` | 1,201,660 IDs, **0 nulls, 0 empties** | Third sentinel trap in this dataset |
| S-B | Length distribution + non-numeric | len 8 and 10 dominate; ~3,975 non-numeric | Formatting noise is real but 0.33% |
| S-C | How widespread is name variance? | **99.82% of IDs have exactly one name** | **Grain = one row per ID.** Opposite of `dim_entidad` |
| S-D | Names spanning multiple IDs? | 8,907 | **Normal here**, unlike the 28 on the entity side |
| S-E | Does `tipo_doc_proveedor` disambiguate length? | len 9 → 95.5% NIT; len 10 → 97.5% cédula | **No truncation, anywhere.** A column we already had answered it |
| S-F | How big is the sentinel problem? | 31 placeholders, **15,385 contracts**, `No Definido` = 13,693 names | Null in staging; unknown member in `dim_proveedor` |

**The reason this round matters more than its size suggests:** every answer is the opposite of
the `nit_entidad` answer, on a column that looks like the same kind of thing. See the comparison
table at the end of section 10B.

---

# 14. Session — Airflow Part 2 (design) + Part 3 (stack up) + impersonation fix

Date: 2026-08-03

---

## 1. Airflow version — pinned 3.3.0

Verified against PyPI release history on 2026-08-03, not from memory.
Released 2026-07-06, ~4 weeks old, no 3.3.1 published yet.

Constraints file used for the local venv:
https://raw.githubusercontent.com/apache/airflow/constraints-3.3.0/constraints-3.12.txt
(713 pinned lines, confirmed reachable)

Provider version taken from that constraints file, not guessed:
- apache-airflow-providers-docker==4.5.7

uv version pinned in the extractor Dockerfile: **0.12.1**
(verified with `docker run --rm ghcr.io/astral-sh/uv:latest --version`)

Cost of 3.x: most Airflow content online targets 2.x. Official 3.x docs first,
blog posts treated as suspect.

---

## 2. Part 2 — design decisions, settled

### 2.1 DAG boundaries: 2 tasks

    extract_incremental >> dbt_build

**Extraction = one task.** The extractor already owns its internal ordering
(extract → GCS → load → advance watermark) inside Python. Splitting it into
Airflow tasks would mean passing GCS paths through XCom and re-implementing a
transactional boundary that already exists. Airflow sees one task, exit code
0 or non-zero.

Cost: coarser retry granularity — a load failure re-runs extraction too. Free
in practice, because extraction is idempotent by construction.

**dbt = one task, `dbt build`.** Not one task per model, not Cosmos. Six models
does not justify mirroring the dbt DAG into Airflow and maintaining two
dependency graphs. `dbt build` already interleaves run + test correctly.

Cost: no per-model view in the Airflow UI. Acceptable — `dbt docs` gives a
better version of that view anyway.

### 2.2 Ordering rule — which layer enforces what

Two distinct rules, and they live in different places:

| Rule | Enforced by |
|---|---|
| extract → upload → load → advance watermark | Python, inside the container |
| extraction → dbt | Airflow's `>>` edge, default `trigger_rule='all_success'` |

Airflow never sees the first three steps. Its only contribution is "don't start
dbt until extraction exits clean."

What makes retries *safe* is not Airflow — it is the two idempotency mechanisms
that already exist beneath it: the deterministic GCS path and the partition
decorator with WRITE_TRUNCATE.

### 2.3 Extractor: container image, not a Python callable

A TaskFlow `@task` callable would require the extractor's full dependency tree
(google-cloud-*, pydantic, requests) installed into the Airflow worker
environment — exactly the dependency collision the isolation was built to avoid.

Use `DockerOperator` against an image in Artifact Registry.

Cost: a build/push step in the loop, slower than editing a function.
Payoff: the artifact Airflow runs is identical to what would deploy anywhere
else.

**Image workflow decided:** build locally, tag with the full Artifact Registry
path from the start, iterate against the local tag, push when done.
`DockerOperator` gets `force_pull=False` so it uses the local image.

### 2.4 Watermark vs `data_interval` — the cost, finally named

Watermark wins (self-heals a multi-day gap; an interval-driven window under
`catchup=False` would silently skip it). What that costs:

1. **Airflow's "Clear" and backfill stop meaning what they normally mean.**
   Airflow assumes each run is parameterised by its own `logical_date` and is
   independently re-runnable. Here, clearing a past run does not re-extract that
   date — it reads whatever the watermark currently says. The button is still in
   the UI. It lies.

2. **`max_active_runs=1` is structural, not tuning.** All cross-run parallelism
   is surrendered, because two runs racing on one watermark row is a
   correctness bug.

3. **Auditability moves out of Airflow.** Normally `logical_date` tells you both
   when a run happened and what data it owns. Here those are decoupled — to know
   what a run extracted you read `secop_meta`, not Airflow's metadata DB.
   Airflow becomes a scheduler that triggers work, not a record of work done.

One-line summary for the README: *bought self-healing against a source with no
CDC, paid for it with Airflow's own replay semantics.*

### 2.5 Deliberately out of scope

- Per-model dbt tasks / Cosmos
- Sensors, SLAs
- Dynamic task mapping (backfill stays a one-time CLI operation outside Airflow)
- Alerting integrations — README bullet as future work, not code
- Re-implementing dbt test severity as Airflow branching

---

## 3. Airflow stack — built and running

### 3.1 Layout

    ~/dev/secop2-elt/airflow/
    ├── docker-compose.yaml
    ├── Dockerfile
    ├── .env              (gitignored)
    ├── .env.example      (committed)
    ├── pyproject.toml
    ├── dags/  logs/  config/  plugins/

### 3.2 Deltas from the official 3.3.0 reference compose file

Removed: `redis`, `airflow-worker`, `flower` (Celery only);
`airflow-triggerer` (deferrable operators only — none used);
both `AIRFLOW__CELERY__*` env vars and the redis `depends_on`.

Changed:
- `CeleryExecutor` → `LocalExecutor`
- `LOAD_EXAMPLES: 'true'` → `'false'`
- `image:` → `build: .` + `image: secop2-airflow:3.3.0`
- `_PIP_ADDITIONAL_REQUIREMENTS` hardcoded empty (deps live in the Dockerfile)

Added to the common env block: `HOST_ADC_PATH`, `GCP_PROJECT_ID`,
`EXTRACTOR_IMAGE`, `DBT_IMAGE` — host-side facts the DAG needs to construct
DockerOperator mounts.

Added to **airflow-scheduler only**: `/var/run/docker.sock:/var/run/docker.sock`.
Only the scheduler needs it — under LocalExecutor, tasks run as scheduler
subprocesses. The apiserver is a viewer; the dag-processor only parses.

**YAML gotcha worth remembering:** `<<:` merges mappings, not sequences.
`volumes:` is a list, so redefining it in a service *replaces* the anchor's list
rather than appending. The scheduler therefore restates all four bind mounts
plus the socket. Miss this and `dags/` silently disappears from the container.

### 3.3 Dockerfile (airflow/)

    FROM apache/airflow:3.3.0
    RUN pip install --no-cache-dir apache-airflow-providers-docker==4.5.7

Extending the image rather than using `_PIP_ADDITIONAL_REQUIREMENTS`, which
reinstalls on every container start (upstream's own comment calls it
quick-checks-only).

### 3.4 .env

    AIRFLOW_UID=501
    FERNET_KEY=<generated>
    AIRFLOW__API_AUTH__JWT_SECRET=<generated>
    HOST_ADC_PATH=$HOME/.config/gcloud/application_default_credentials.json
    GCP_PROJECT_ID=secop2-project
    EXTRACTOR_IMAGE=...
    DBT_IMAGE=...

Fernet key must be 32 url-safe-base64 bytes:
`python3 -c "import base64,os;print(base64.urlsafe_b64encode(os.urandom(32)).decode())"`
`openssl rand -base64 32` can emit `+` and `/` and produces an invalid key.

**Airflow gets its own `.env`, separate from the repo root one.** This compose
file uses `env_file:`, which injects every variable into every container —
`SOCRATA_APP_TOKEN` has no business being in Airflow's environment.

### 3.5 Local venv (airflow/)

    uv venv --python 3.12
    uv pip install "apache-airflow==3.3.0" "apache-airflow-providers-docker==4.5.7" \
      --constraint "https://raw.githubusercontent.com/apache/airflow/constraints-3.3.0/constraints-3.12.txt"

`--constraint` is not style. Airflow's dependency tree is large enough that
unconstrained resolution either hangs or lands on an untested combination.

This venv is **only** for PyCharm autocomplete and DAG unit tests. Airflow runs
in Docker. Nothing here is on the execution path. Say so in the README.

### 3.6 Verified running

Five services, four staying up:

| Service | State |
|---|---|
| postgres | Up (healthy) |
| airflow-init | **Exited (0)** — one-shot job, correct |
| airflow-apiserver | Up (healthy), :8080 |
| airflow-scheduler | Up (healthy) |
| airflow-dag-processor | Up (healthy) |

`docker compose exec airflow-scheduler airflow version` → `3.3.0`
`docker compose exec airflow-scheduler docker ps` → lists the host's containers

That last command is the whole Docker-outside-of-Docker design proving itself:
the scheduler container listed the host's containers, *including itself*. It is
not running a nested Docker — it holds a phone line to the host daemon.

---

## 4. Docker socket — environment finding

Docker Desktop for Mac's real endpoint is `~/.docker/run/docker.sock`.
`/var/run/docker.sock` exists only as a compatibility symlink, created when
*Settings → Advanced → "Allow the default Docker socket to be used"* is enabled.

It was already enabled on this machine, so the mount works. A fresh clone on a
default Docker Desktop install would fail. **One README line required:**
requires that setting enabled.

Trade-off already accepted: mounting the socket gives the scheduler container
root-equivalent access to the host. Fine for a single-operator local box, not
for a shared machine.

---

## 5. The impersonation finding — the real work of this session

### 5.1 The problem

ADC type checked:

    python3 -c "import json,os;print(json.load(open(os.path.expanduser(
      '~/.config/gcloud/application_default_credentials.json')))['type'])"
    → authorized_user

`authorized_user` = the human, who is **Owner** on secop2-project.

The extractor built all four GCP clients with `project=` and no `credentials=`,
so it fell back to ADC. **The entire 5.4M-row backfill ran as Owner.** The three
least-privilege service accounts existed in Terraform and were used by dbt, but
the extractor never touched them.

Two consequences: the backfill could never have hit a permissions error, so
`sa-secop-pipeline`'s IAM bindings had never actually been tested; and
containerising as-is would have meant mounting personal Owner credentials into
a container — strictly worse than before.

### 5.2 The fix — and the trap in the obvious version

The obvious fix, `gcloud auth application-default login
--impersonate-service-account=...`, **would have broken dbt.** It rewrites the
single global ADC file. `profiles.yml` impersonates `sa-secop-dbt` *on top of*
ADC, which works because the human holds `serviceAccountTokenCreator` on the dbt
SA. If ADC became `sa-secop-pipeline`, the pipeline SA would need tokenCreator
on the dbt SA to chain — a binding Terraform never granted.

Correct fix: impersonate **explicitly in code**, leaving ADC as the human
identity. Same pattern dbt already uses. One credential file, two consumers,
each impersonating its own SA.

`config.py` — new setting:

    impersonate_service_account: str | None = None

`config.py` — new module-level factory:

    @lru_cache(maxsize=1)
    def get_credentials():
        from google.auth import default, impersonated_credentials
        settings = get_settings()
        source, _ = default()
        if not settings.impersonate_service_account:
            logger.info("credentials: ADC direct (no impersonation)")
            return source
        logger.info("credentials: impersonating %s",
                    settings.impersonate_service_account)
        return impersonated_credentials.Credentials(
            source_credentials=source,
            target_principal=settings.impersonate_service_account,
            target_scopes=["https://www.googleapis.com/auth/cloud-platform"],
        )

Also added `logger = logging.getLogger(__name__)` at module level.

Design notes:
- Lazy import — `config.py` still imports with zero credentials, so tests and
  `--help` stay credential-free.
- `lru_cache` — impersonation is an STS round trip. Four clients building four
  independent Credentials objects means four token exchanges at startup and four
  separate refresh cycles. One shared object, one exchange.
- Default `None` — nothing changes until opted in, so both paths are testable.
- `google-auth` is already transitive via every google-cloud-* package. No
  dependency change.

**Four call sites**, each gaining `credentials=get_credentials()`:

| File | Client |
|---|---|
| config.py | `SecretManagerServiceClient` (inside `resolve_token`) |
| storage.py | `storage.Client` |
| loader.py | `bigquery.Client` |
| watermark.py | `bigquery.Client` |

Miss one and that one still runs as Owner.

`project=` deliberately kept explicit: impersonated credentials carry no quota
project, so a client relying on inference would fail on billing attribution.

### 5.3 The silent-failure trap

First attempt used `SECOP_IMPERSONATE_SERVICE_ACCOUNT`. `SettingsConfigDict`
has **no `env_prefix`**, so pydantic-settings looked for
`IMPERSONATE_SERVICE_ACCOUNT`, and `extra="ignore"` discarded the prefixed one
without complaint. The field stayed `None`, the early return fired, and the run
authenticated as Owner exactly as before — no error, no warning, identical log
output.

This is precisely why the `credentials:` log line was added. Correct usage:

    IMPERSONATE_SERVICE_ACCOUNT=sa-secop-pipeline@secop2-project.iam.gserviceaccount.com \
      uv run secop-elt incremental

### 5.4 Verified

    credentials: impersonating sa-secop-pipeline@secop2-project.iam.gserviceaccount.com
    incremental from 2026-07-21 (watermark 2026-07-28 - 7d lookback)
    run 8dc55a853454: 2 windows, fingerprint 2026-08-03T13:47:43.535Z
    window 2026-07: 106840 rows -> ...ingestion_date=2026-08-03/window=2026-07.jsonl.gz (37.4 MB)
    window 2026-08: 1906 rows -> ... (0.5 MB)
    loading .../ingestion_date=2026-08-03/*.jsonl.gz -> secop2-project.secop_raw.contratos$20260803
    loaded 108746 rows (450583341 bytes processed)
    watermark[incremental] -> 2026-08-03 (108746 rows)
    run 8dc55a853454 finished: success (2/2 windows, 108746 rows)

One run exercised all four permission paths as the pipeline SA: Secret Manager
read, GCS write, BigQuery load into `secop_raw`, BigQuery DML into `secop_meta`.
All passed. **The IAM bindings were correct from the start — they had simply
never been tested.** That is now demonstrated rather than assumed.

---

## 6. Credentials in the container — corrected design

Initial plan was to mount ADC into the Airflow container. **Wrong, and the
reason is the core Docker-outside-of-Docker trap:**

`DockerOperator` does not run the container inside Airflow. It talks to the
*host's* daemon through the socket, and the daemon creates a **sibling**
container. Therefore:

- Every path in a `DockerOperator` mount is resolved **by the host daemon
  against the host filesystem**, not inside the Airflow container.
- Credentials must reach the *extractor* container, which the host launches
  directly.
- **Airflow itself never touches GCP and needs no credentials at all.**

Final design: `DockerOperator` mounts `HOST_ADC_PATH` read-only into the child
container and sets `IMPERSONATE_SERVICE_ACCOUNT`. Airflow only needs to *know*
the host path, passed as a plain env var.

Honest framing for the README: this is not zero-credential. A file exists on
disk. The difference from a service account key is specific and real — it is a
personal OAuth refresh token, revocable in one command
(`gcloud auth application-default revoke`), not a standing service identity.
**"No key files" was never "no credentials" — it was "no long-lived,
unrevocable, silently-leakable ones."**

---

## 7. Corrections #22–#28 (Claude's, this session)

22. Predicted the compose file defines 4 services. It defines **5** —
    `airflow-dag-processor` is standalone in Airflow 3.x, split out of the
    scheduler. Missed a real 3.x architecture change.
23. Wrote the service name as `airflow-api-server`. It is `airflow-apiserver`,
    one word.
24. Said to mount ADC into the Airflow container. Wrong — DooD means mount
    paths are host paths, and Airflow needs no GCP credentials at all. The
    correction made the design smaller.
25. Left `airflow-init` as a comment placeholder while telling Daniel to "keep
    the upstream block" — but he was typing by hand, so there was nothing to
    keep. Broke compose validation:
    `services.airflow-init must be a mapping`.
26. Predicted uv `0.9.7`. Actual `0.12.1` — four minor versions off.
27. Predicted the `serviceAccountTokenCreator` binding on `sa-secop-pipeline`
    would be missing. It was present. Reasoning was that nothing would have
    forced it to be added; the flaw was assuming the bindings were built
    reactively when they were built declaratively up front for all three SAs.
28. Predicted the first impersonated run would fail on a downstream permission,
    most likely `secop_meta`. It succeeded completely on the first attempt.

Pattern worth noting across 26–28: three consecutive wrong predictions, all in
the same direction — assuming something would be missing or broken. Version
numbers from memory in particular are now wrong more often than right in this
project.

---

## 8. Open items — start of next session

**Immediate, in order:**

1. `.dockerignore` at repo root — **before** the Dockerfile. Must exclude
   `.env`, `.venv/`, `**/.venv/`, `.git/`, `**/__pycache__/`, `airflow/`,
   `dbt/`, `terraform/`, `out/`, `scripts/`, `*.log`, `.DS_Store`,
   `PROJECT_NOTES.md`. Without it, `COPY` ships the Socrata token into an
   image layer and a macOS-built `.venv` into a Linux container.
2. Extractor `Dockerfile` at repo root. Shape agreed: `python:3.12-slim`, uv
   binary copied from `ghcr.io/astral-sh/uv:0.12.1`, two `uv sync --frozen`
   calls (deps layer separate from source layer for cache reuse),
   `PYTHONUNBUFFERED=1`, non-root `appuser`, `ENTRYPOINT ["secop-elt"]` and no
   `CMD` so `docker run <image> incremental` works and `DockerOperator`'s
   `command=` appends naturally.
3. Build and run the extractor image **by hand**, outside Airflow, until
   `docker run ... incremental` completes a real run. Wiring it into a DAG
   before that means every failure has two possible causes.
4. dbt image, same treatment.
5. The DAG itself — 2 tasks, `catchup=False`, `max_active_runs=1`,
   schedule 11:00 UTC, `execution_timeout` set, retries only for transient
   failures.

**Decisions still open:**

- **`env_prefix="SECOP_"` in `SettingsConfigDict`.** Currently the settings
  occupy generic environment names — `PAGE_SIZE`, `MAX_RETRIES`,
  `REQUEST_TIMEOUT_S` — which is a collision risk once the container shares an
  environment with Airflow-injected variables. A prefix makes every variable
  unambiguously ours. Cost: rename across `.env` and docs. Recommendation: do
  it before the container multiplies where these names appear.
- **Apple Silicon / platform.** Local builds are `linux/arm64`, correct for
  local `DockerOperator`. Anything running on GCP compute needs
  `--platform linux/amd64`; without it the failure is an `exec format error`
  that reads like a corrupt image. README note required.

**README lines owed:**

- Airflow 3.3.0 pinned, verified 2026-08-03
- Requires Docker Desktop's "Allow the default Docker socket" setting
- The local `airflow/.venv` is for editor/tests only; Airflow runs in Docker
- The watermark-vs-`data_interval` trade-off sentence from §2.4
- The credentials framing from §6


# 15. Session — Containerisation (extractor + dbt), and what it exposed

Date: 2026-08-04

The goal was packaging. The value was the two correctness bugs that packaging
uncovered.

---

## 1. Extractor Dockerfile — built, verified

`Dockerfile` at repo root. Final shape:

    FROM python:3.12-slim
    COPY --from=ghcr.io/astral-sh/uv:0.12.1 /uv /uvx /usr/local/bin/
    ENV PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy \
        UV_CACHE_DIR=/tmp/uv-cache UV_PYTHON=python3.12 \
        UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/app/.venv \
        PATH="/app/.venv/bin:$PATH"
    RUN useradd --create-home --uid 1000 appuser
    WORKDIR /app
    RUN chown appuser:appuser /app
    USER appuser
    COPY --chown=appuser:appuser pyproject.toml uv.lock ./
    RUN uv sync --frozen --no-install-project --no-dev
    COPY --chown=appuser:appuser README.md ./
    COPY --chown=appuser:appuser src/ ./src/
    RUN uv sync --frozen --no-dev --no-editable
    ENTRYPOINT ["secop-elt"]

Decisions worth defending in an interview:

| Choice | Reason |
|---|---|
| uv copied from its own image, not `pip install uv` | Keeps uv out of the runtime environment where it could take part in dependency resolution. Cost: one more registry (ghcr.io) that must be up at build time |
| `UV_PYTHON=python3.12` + `UV_PYTHON_DOWNLOADS=never` | Without these, uv may download a managed CPython and install into *that*. Two Pythons in one image, and `PATH` pointing at the wrong venv. `never` turns a silent surprise into a build failure |
| No `PYTHONDONTWRITEBYTECODE` | The reflex pairing with `PYTHONUNBUFFERED`, deliberately omitted: it is inherited by the subprocess uv uses to precompile and can silently cancel `UV_COMPILE_BYTECODE=1` |
| `USER appuser` **before** the sync, not a trailing `chown -R` | `chown -R` rewrites every file's metadata, so Docker writes a second full copy of the venv as a new layer. Building as the final user avoids duplicating ~150 MB |
| `--no-editable` on the second sync | Default `uv sync` writes a `.pth` pointing at `/app/src`, so the venv is not self-contained. Same class of breakage as the iCloud incident |
| Two `uv sync` calls | Measured: editing `socrata.py` and rebuilding took **2.0s**, deps layer cached |
| No `CMD` | There is no safe default between `backfill` and `incremental`. Forcing the caller to say which is correct, and `DockerOperator`'s `command=` appends naturally |

Verified by hand, in order: `--help` (credential-free, proves the lazy import in
`get_credentials` still holds) → a real `incremental` → a second `incremental`
on the same day.

**Idempotency demonstrated, not assumed:**

| | Run 1 | Run 2 |
|---|---|---|
| Rows loaded | 108,746 | 108,746 |
| Partition | `$20260804` | `$20260804` |
| Watermark after | 2026-08-04 | 2026-08-04 |

Pre-edits-window build. Post-fix the same run loads 144,164 rows — see §16.9 for the same table reproduced under Airflow.

---

## 2. Finding #1 — `IncompleteRead` slips past urllib3's Retry

First containerised run died mid-page 4:

    ('Connection broken: IncompleteRead(3387 bytes read, 2757 more expected)')

The container was not at fault. The run failed **cleanly** — 0 rows to GCS, 0 to
BigQuery, watermark untouched, run marked `failed` in `secop_meta.load_runs`.
The failure-path design held up under a real failure for the first time.

**Why `max_retries=5` did not fire.** `urllib3.util.retry.Retry` on the
`HTTPAdapter` retries failures that occur **before** the response object is
handed to the caller — connect errors, DNS, status codes in the forcelist. This
connection succeeded. The break happened while reading the body, after the
adapter had already stepped away. `IncompleteRead` therefore bypasses it every
time.

Not an edge case here: pages carry 85 columns at ~45 MB, over an international
link. Observed rate roughly 1 in 2 runs before the fix.

**Fix — body-level retry inside `SocrataClient._get`.** Wrap the request in a
loop catching `ChunkedEncodingError`, `ConnectionError`, `Timeout` and
`ValueError` (a truncated body can also surface as a `JSONDecodeError`, which
subclasses `ValueError`). Sleep `backoff_factor ** attempt` → 2s, 4s, 8s, 16s.

`SocrataError` is deliberately **not** caught: it subclasses `RuntimeError` and
escapes the handler, so a 400 from a malformed SoQL query fails immediately
instead of retrying five times.

Safe to re-issue because keyset pagination is stateless — every request is fully
described by its own params. No cursor, no server-side session.

**Cost:** the retry unit is one request, so a failure re-downloads the full 45 MB
page. Socrata supports no partial-body resume, so there is no cheaper option.

**Retries stay at 5.** If Socrata is down, the run should fail so Airflow retries
tomorrow, not hang for an hour.

---

## 3. Finding #2 — the incremental run never saw edits to old contracts

Spotted from a log line, not from the code: the incremental start date moved
from `2026-07-27` to `2026-07-28` and the row count stayed byte-identical at
106,840. A date-driven window whose size does not respond to the date is not
filtering on that date.

`_run` built every window from `window_where`, which filters on
`fecha_de_firma` alone. **`incremental_where` — the `OR ultima_actualizacion`
predicate, written specifically for this — was dead code. Never called.**

A contract signed in 2020 and edited yesterday was never re-fetched. `secop_raw`
kept the stale copy indefinitely.

### Measured before fixing

    curl -sG "$B" -H "$T" \
      --data-urlencode '$select=count(1) as n' \
      --data-urlencode "\$where=ultima_actualizacion >= '2026-07-28T00:00:00.000' \
                        AND fecha_de_firma < '2026-07-01T00:00:00.000'"
    → 35418

Three possible answers and three different responses were named in advance:
~0 → delete the dead code; thousands → add a window; millions → the publisher
stamps the column on every republish, making it useless as a change signal.
**Middle case.** Fixing it does not mean re-downloading the dataset daily.

### The fix

`socrata.py` — `incremental_where` replaced by:

    @staticmethod
    def edits_where(since: date, before: date) -> str:
        return (f"ultima_actualizacion >= '{since.isoformat()}T00:00:00.000' "
                f"AND fecha_de_firma < '{before.isoformat()}T00:00:00.000'")

`extract.py` — windows now carry their own predicate. The tuple changed from
`(start, end, label)` to `(label, where)`, so `_run` no longer assumes every
window is a month of `fecha_de_firma`:

    windows: list[tuple[str, str]]     # (label, where-clause)
    for label, where in windows:
        expected = self.socrata.count(where)
        ... self.socrata.paginate(where) ...

`run_backfill` and `run_incremental` each build their own list.
`run_incremental` appends one more:

    first_month = date(start.year, start.month, 1)
    windows.append(("edits", self.socrata.edits_where(start, first_month)))

**No overlap by construction.** `fecha_de_firma < first_month` is the exact
complement of the month windows' range, so a row cannot land in both.

### Verified

    window 2026-07: 106840 rows
    window 2026-08:   1906 rows
    window edits:    35418 rows   -> window=edits.jsonl.gz (10.2 MB)
    loaded 144164 rows

106,840 + 1,906 + 35,418 = 144,164. The edits window matched the pre-flight
count exactly, which is what confirms the boundary is right.

### Ceiling, stated rather than hidden

`ultima_actualizacion` is **42% null**. No change-detection scheme built on it
can ever see more than 58% of contracts. This is a property of the source, not
of the pipeline. README limitation, not a TODO.

### Downstream check — dedup already handles it

`stg_contratos` deduplicates with:

    qualify row_number() over (
        partition by id_contrato
        order by ingestion_date desc, extracted_at desc
    ) = 1

`ingestion_date desc` picks the newest copy, so an edited contract's new version
wins over the backfilled one. **No dbt change was needed** — checked rather than
assumed, because the fix would have been invisible downstream if the ordering
had been arbitrary.

---

## 4. Finding #3 — the `.env` Socrata token was wrong

    echo "length: ${#SOCRATA_APP_TOKEN}"   # from .env         → 39
    gcloud secrets versions access latest --secret=socrata-app-token → 25

Socrata tokens are 25 characters. The `.env` value produced
`permission_denied: Invalid app_token specified`.

`config.resolve_token()` checks `socrata_app_token` **before** Secret Manager,
so every local `uv run secop-elt` had been sending a bad token. The container
was unaffected — `.dockerignore` excludes `.env`, so it fell through to Secret
Manager.

**The container was more correct than the laptop.** Resolution: delete the token
line from `.env` entirely and let Secret Manager be the only source.

---

## 5. `env_prefix="SECOP_"` — decided and applied

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="SECOP_",
        extra="ignore",
    )

Originally justified as collision avoidance. That argument is weak — the DAG
passes `DockerOperator` an explicit `environment={}` dict rather than inheriting
Airflow's environment wholesale.

**The real argument is §14.5.3.** `extra="ignore"` is correct and permanent: a
container must tolerate environment it does not own. That makes every misspelled
setting silently discarded, forever, with no way to `print(settings)` from
inside a container. A prefix makes the app's variables visibly namespaced, so a
typo is catchable by eye in the DAG file instead of at runtime.

Not affected: `GOOGLE_APPLICATION_CREDENTIALS` and `GOOGLE_CLOUD_PROJECT`, which
are read by Google's libraries, not by pydantic.

Verification is the `credentials:` log line, again. `impersonating ...` means the
prefix took; `ADC direct` would mean it did not and the run is Owner.

---

## 6. dbt image — built, verified

`dbt/Dockerfile`, same shape as the extractor with three differences:

1. **No second `uv sync`.** `dbt/` has no `[build-system]` and is not an
   installable package. `dbt` comes straight from the venv.
2. **The SQL ships.** `models/`, `macros/`, `tests/`, `dbt_project.yml`,
   `profiles.yml` are all read at runtime.
3. **`dbt deps` runs at build time**, in its own layer above the venv and below
   the models — so editing a model does not re-download `dbt_utils`.

`ENV DBT_PROFILES_DIR=/dbt` is baked in, retiring the per-session
`export DBT_PROFILES_DIR=$(pwd)`.

`dbt/.dockerignore`: `target/`, `dbt_packages/`, `logs/`, `.venv/`,
`__pycache__/`, `.DS_Store`. All regenerable.

### `dbt debug` — one failed check, accepted

    Connection test: [OK connection ok]
    1 check failed:
    Error from git --help: Could not find command ... "git"

`python:3.12-slim` has no git. **Cosmetic here:** `dbt_utils` comes from the dbt
Hub as a tarball, not a git clone, so `dbt deps` and `dbt build` both work.
Revisit only if `packages.yml` ever gains a git-sourced package.

Connection line confirms impersonation survived containerisation:
`impersonate_service_account: sa-secop-dbt@secop2-project.iam.gserviceaccount.com`

### `dbt build` in the container

    Found 6 models, 44 data tests, 1 source, 681 macros
    stg_contratos          CREATE TABLE (5.5m rows, 5.0 GiB) in 11.78s
    dim_entidad            CREATE TABLE (5.6k rows, 662.9 MiB) in 4.11s
    dim_proveedor          CREATE TABLE (1.2m rows, 316.8 MiB) in 5.84s
    fct_contratos          CREATE TABLE (5.5m rows, 1.3 GiB) in 7.04s
    agg_entidad_ejecucion  CREATE TABLE (3.5k rows, 403.0 MiB) in 4.51s
    agg_entidad_modalidad  CREATE TABLE (55.1k rows, 539.0 MiB) in 5.61s

    Done. PASS=49 WARN=1 ERROR=0 SKIP=0 TOTAL=50   (56.81s)

Identical to the local result. The single WARN is the intentional one:
419 rows where `valor_pagado / valor_del_contrato > 1.5`.

`agg_entidad_ejecucion` is now built, closing the three tests that §10D carried
as outstanding. **Project total: 6 models, 44 data tests, one intentional
warning.**

---

## 7. Corrections #29–#30 (Claude's, this session)

29. Predicted the ADC bind mount would fail on a uid mismatch — host file mode
    0600 owned by uid 501, container user uid 1000. It read fine on the first
    attempt; Docker Desktop's file sharing layer maps ownership for bind mounts.
    Flagged as "I don't know which way this lands," which was the right framing,
    but it still cost a paragraph on a non-problem.
30. Recommended installing `git` into the dbt image to clear a cosmetic
    `dbt debug` check. `apt-get` could not reach `deb.debian.org` from the build
    container — three retries, **eight minutes**, then `exit code 100`. Reverted.
    The failure was environmental, but the recommendation was the error:
    a change with no functional payoff should not have been proposed at all.

Running pattern from #26–#30: five of the last twelve calls wrong, still skewed
toward predicting breakage. #30 adds a second failure mode — proposing cosmetic
changes to a working system.

---

## 8. New open item — the 90-day partition expiry will truncate staging

`secop_raw` carries `defaultPartitionExpirationMs = 7776000000` (90 days),
correctly partitioned on `ingestion_date`.

The backfill landed 5.4M rows in **one** `ingestion_date` partition. Around
**late October 2026** that partition expires and is deleted.

`stg_contratos` is a full-rebuild table reading from `secop_raw`. The next
`dbt build` after that date produces a staging table containing only the last
90 days of *ingested* contracts, and the marts follow. No error. A much smaller
number, silently.

Same failure class as the future-watermark bug and the partition-expiry trap
from §2: succeeds loudly, destroys correctness quietly.

| Option | Cost |
|---|---|
| Remove expiry on `secop_raw` | Storage grows without bound, ~5 GB/month |
| Make `stg_contratos` incremental | Staging becomes the durable copy, raw becomes a true landing zone. The standard answer and the strongest interview signal |
| Longer expiry (e.g. 400 days) | Buys time, does not solve it |

**Decision: option 2, but not now.** ~85 days of runway. Airflow first, then
this, then the dashboard. Recorded rather than acted on, deliberately.

---

## 9. Commits

    07c3f8d  feat: containerise extractor and dbt, add edits window
             (Dockerfiles, .dockerignores, IncompleteRead retry, edits
              window, env_prefix SECOP_)
    ...      fix(dbt): drop git install from image, unavailable at build time

One commit for the containerisation rather than five: the retry and the edits
window were both found *by* containerising, and splitting them would tell a
less honest story than the one that actually happened.

---

## 10. Commands — this session

Extractor:

    cd ~/dev/secop2-elt
    docker build -t secop-extractor:0.1.0 .
    docker run --rm secop-extractor:0.1.0 --help
    docker run --rm \
      -v "$HOME/.config/gcloud/application_default_credentials.json:/tmp/adc.json:ro" \
      -e GOOGLE_APPLICATION_CREDENTIALS=/tmp/adc.json \
      -e GOOGLE_CLOUD_PROJECT=secop2-project \
      -e SECOP_IMPERSONATE_SERVICE_ACCOUNT=sa-secop-pipeline@secop2-project.iam.gserviceaccount.com \
      secop-extractor:0.1.0 incremental

dbt:

    cd ~/dev/secop2-elt/dbt
    docker build -t secop-dbt:0.1.0 .
    docker run --rm secop-dbt:0.1.0 --version
    docker run --rm \
      -v "$HOME/.config/gcloud/application_default_credentials.json:/tmp/adc.json:ro" \
      -e GOOGLE_APPLICATION_CREDENTIALS=/tmp/adc.json \
      -e GOOGLE_CLOUD_PROJECT=secop2-project \
      secop-dbt:0.1.0 debug        # then: build

Token, from the source of truth rather than `.env`:

    export SOCRATA_APP_TOKEN=$(gcloud secrets versions access latest \
      --secret=socrata-app-token --project=secop2-project \
      --impersonate-service-account=sa-secop-pipeline@secop2-project.iam.gserviceaccount.com)

`GOOGLE_CLOUD_PROJECT` is not read by pydantic — it silences
`google.auth._default: No project ID could be determined`. Functionally inert
(every client passes `project=` explicitly) but a run should produce zero
WARNING lines so that a WARNING means something.

---

## 11. Open items — start of next session

**Immediate, in order:**

1. **The DAG.** `airflow/dags/secop_daily.py`. Two `DockerOperator` tasks,
   `extract_incremental >> dbt_build`. Everything about it is already decided in
   §14.2: `catchup=False`, `max_active_runs=1`, schedule 11:00 UTC,
   `execution_timeout` set, retries only for transient failures,
   `force_pull=False` so the local image tags are used.
   Reminder from §14.6: every mount path in the DAG is a **host** path, resolved
   by the host daemon. The extractor task mounts `HOST_ADC_PATH` read-only and
   sets `SECOP_IMPERSONATE_SERVICE_ACCOUNT`; the dbt task mounts the same file
   and needs no prefix, since `profiles.yml` handles its own impersonation.
2. Trigger the DAG manually from the UI. Confirm both tasks green and the row
   counts match a by-hand run.
3. README lines owed — the list in §14.8 plus, from this session: the
   `ultima_actualizacion` 42%-null ceiling, the idempotency table from §1, and
   the partition-expiry item from §8 as a known limitation with a stated plan.

**Then:**

4. `stg_contratos` → incremental materialisation (§8). Before late October.
5. FastAPI on Cloud Run, reading `secop_marts` as `sa-secop-dashboard`.
6. Next.js on Vercel.

**Decisions still open:**

- **Apple Silicon / platform.** Unchanged from §14.8. Local builds are
  `linux/arm64`, correct for local `DockerOperator`. Anything on GCP compute
  needs `--platform linux/amd64`, or the failure is an `exec format error` that
  reads like a corrupt image. README note required.
- **A `Makefile`.** Third time this project has hit "re-export the token / the
  profiles dir every session." Not before the DAG.
- **Push images to Artifact Registry.** Not needed while `DockerOperator` runs
  against the local daemon. Becomes required the moment anything runs on GCP
  compute — and that is where the `--platform` note above bites.

---

## 12. Sequence

    [done]   Terraform
    [done]   Python extractor + full backfill
    [done]   dbt — 6 models, 44 tests
    [done]   Airflow stack running in Docker
    [done]   Extractor image — built, idempotent, edits window verified
    [done]   dbt image — built, PASS=49 WARN=1 in the container
    [here]   The DAG
    [next]   stg_contratos incremental (before late October)
    [then]   FastAPI on Cloud Run
    [then]   Next.js on Vercel

---

***Sibling container** — a container started by `DockerOperator` through the
host's Docker daemon. It is not nested inside Airflow, so every path it mounts
is a host path.*


# 16. Session — the Airflow DAG
 
Date: 2026-08-04
 
The DAG was the last item in the orchestration phase. It is 110 lines and
contains no logic, which is the point: everything hard already lives inside the
two container images. The value of the session was three findings that only
surfaced by running it.
 
---
 
## 1. `airflow/dags/secop_daily.py` — shape as built
 
Two `DockerOperator` tasks, `extract_incremental >> dbt_build`. Everything from
§14.2 held. What the file adds beyond that design:
 
| Setting | Value | Reason |
|---|---|---|
| `mount_tmp_dir` | `False` | **Mandatory under DooD.** See §16.2 |
| `docker_url` | `unix://var/run/docker.sock` | The provider's own default literal, stated explicitly |
| `auto_remove` | `"force"` | Matches `docker run --rm` from the by-hand runs. `"success"` would keep failed containers for inspection — unnecessary, the operator streams container stdout into the task log |
| `force_pull` | `False` | Local image tags, no registry in the loop |
| `dagrun_timeout` | 2 hours | New. With `max_active_runs=1`, one hung run blocks every future run indefinitely. `execution_timeout` caps a task; this caps the run |
| `execution_timeout` | 45 min / 20 min | Extract needs headroom for the §15.2 body-level retry ladder |
| `retries` | 2 / 1 | Asymmetric. See §16.10, correction #32 |
 
Module-level env vars pass through a `_require()` guard that raises at
DAG-parse time on empty values or on an uninterpolated `$`. An import error is
loud and visible in the UI; a bad mount path is a confusing runtime failure
several minutes in.
 
`mounts` is constructed per-task rather than shared, so two operators never
alias one `Mount` object.
 
---
 
## 2. The second DooD trap — `mount_tmp_dir`
 
§14.6 established that every mount path in the DAG is a **host** path. The
consequence not previously written down:
 
`DockerOperator` defaults to `mount_tmp_dir=True`. It creates a temp directory
**inside the Airflow container** and asks the host daemon to bind-mount it into
the child. The host has no such path. The mount fails, or silently produces an
empty directory.
 
`mount_tmp_dir=False` is a hard requirement of Docker-outside-of-Docker, not a
tuning knob.
 
---
 
## 3. Airflow 3.3.0 — behaviours confirmed by running it
 
Recorded because most Airflow material online targets 2.x.
 
| Behaviour | Confirmed |
|---|---|
| `from airflow.sdk import DAG` | Works. `airflow.sdk` is the 3.x public interface |
| Who parses DAG files | **`airflow-dag-processor`**, not the scheduler. Its environment is the one `os.environ` reads |
| Serialisation | The parsed DAG is written to the metadata DB. `image`, `environment`, `mounts` are frozen at parse time — editing `.env` does nothing until `docker compose up -d`. `restart` reuses the old environment |
| Pass condition | `airflow dags list-import-errors` → `No data found` |
| DAG versioning | Runs are tagged `v1`, `v2`. Editing the file bumped the version, so a run is provably against known code |
| `catchup=False` on unpause | Still creates **one** run for the most recent interval. It suppresses backfill, not the current interval |
| Manual runs | Carry `logical_date=None`, `data_interval_start/end=None`. Airflow 3 made these nullable — a hand-triggered run owns no time slice, it owns "now" |
| UI timezone | Renders local (COT, UTC−5) while cron is evaluated in UTC. `0 11 * * *` displays as a 06:00 next-run |
 
That `logical_date=None` case is worth keeping: it is the position this pipeline
takes for *every* run. Airflow 3 arriving at the same conclusion for manual runs
is a useful thing to point at when defending §14.2.4.
 
---
 
## 4. Correction #31 — the unpause misread
 
`airflow dags unpause secop_daily` printed:
 
    dag_id      | is_paused
    secop_daily | True
 
Read as a failure and a fix was prescribed. **The command reports the state
before the change.** The unpause had worked. Proof was in the timestamps: the
scheduled run's `extract_incremental` started the same second the command ran,
and a paused DAG cannot start tasks.
 
Cost: one wasted exchange. Failure mode is the familiar one — reading an
unexpected value as breakage instead of checking what the output means.
 
---
 
## 5. `max_active_runs=1` proved itself, unforced
 
Two runs existed at once: the scheduled 11:00 UTC run created on unpause, and a
manual trigger issued 20 seconds later.
 
    scheduled  dbt_build            ends   13:43:07
    manual     extract_incremental  starts 13:43:09
 
Two seconds. The manual run sat queued through the entire scheduled run. This
was not arranged — it happened because the DAG was unpaused and triggered in
quick succession, and it is the first evidence that the structural constraint
from §14.2.4 does what it claims under a real race.
 
---
 
## 6. Finding — SSL break on a BigQuery metadata GET
 
The first scheduled `dbt_build` failed at 1m03s:
 
    [ERROR]: Unhandled error while executing
    HTTPSConnectionPool(host='bigquery.googleapis.com', port=443):
      Max retries exceeded with url:
      /bigquery/v2/projects/secop2-project/datasets/secop_marts/tables/dim_proveedor
      (Caused by SSLError(SSLEOFError(8, '[SSL: UNEXPECTED_EOF_WHILE_READING]
       EOF occurred in violation of protocol')))
 
    Done. PASS=44 WARN=1 ERROR=1 SKIP=4 TOTAL=50
 
The TCP connection died mid-request. Three models were running concurrently
under `threads: 4`; `dim_proveedor` happened to hold the broken socket. Nothing
about that model is special — the same run succeeded six minutes later.
 
**Same family as §15.2's `IncompleteRead`:** a connection that dies *after* the
request has been handed off, slipping past a retry layer that only covers
connect-time failures. Second occurrence in this project, second different
library. This is a pattern worth a README line, not an incident.
 
### Fix, two layers
 
1. `profiles.yml` → `job_retries: 3`. Retries the individual failing BigQuery
   operation. **Partial fix at best:** the default was already `1` and did not
   help, because the failure was a metadata `GET` before a job existed.
2. `secop_daily.py` → `dbt_build` `retries=1`. The load-bearing change.
Cost of layer 2 when it fires: one extra full build, ~8 GiB scanned. At one
build per day that is ~240 GiB/month against a 1 TB free tier. The retry is not
what will exhaust the budget.
 
---
 
## 7. Limitation — a failed `dbt build` leaves the marts partially updated
 
The failure above was *partial*. `fct_contratos`, `agg_entidad_ejecucion` and
`agg_entidad_modalidad` all rebuilt with fresh data. `dim_proveedor` did not.
`secop_marts` sat internally inconsistent for six minutes.
 
dbt was honest about it: the `relationships` test between `fct_contratos` and
`dim_proveedor` came back `SKIP`, not `PASS`. No false green. But there is no
cross-model transaction, and once the dashboard reads these tables that window
is user-visible.
 
README limitation with a stated consequence, not a TODO.
 
---
 
## 8. Finding — duplicate YAML key, silently overridden
 
`job_retries: 3` was added to `profiles.yml` and `dbt debug` still reported
`job_retries: 1`. Two `job_retries` keys existed in the same mapping — the new
one near `threads`, a pre-existing one at the bottom next to
`job_execution_timeout_seconds`. YAML does not error on duplicates. Last wins.
 
**Third config layer in this project to fail without erroring:**
 
| Layer | Silent failure |
|---|---|
| pydantic-settings | `extra="ignore"` discarded a prefixed env var (§14.5.3) |
| Docker Compose | `<<:` merges mappings, not sequences — a service `volumes:` list replaces the anchor's (§14.3.2) |
| YAML itself | Duplicate key, last wins, no warning |
 
Guard if wanted later: `yamllint`'s `duplicate-key` rule is on by default. Not
adopted — tooling addition, deferred deliberately.
 
Second-order lesson, which cost a cycle: `profiles.yml` is **COPY'd into the dbt
image at build time**. Editing it on the host changes nothing until a rebuild.
 
---
 
## 9. Verified run
 
`manual__2026-08-04T14:16:21`, DAG version **v2**, duration 6m54s, both tasks on
try 1.
 
    extract_incremental   loaded 144164 rows (600096150 bytes processed)
    dbt_build             OK created secop_marts.dim_proveedor
                            (1.2m rows, 316.8 MiB) in 7.06s
                          Done. PASS=49 WARN=1 ERROR=0 SKIP=0 TOTAL=50
 
`SKIP=0` is the load-bearing number. It is the direct evidence that nothing was
silently skipped downstream of a failure, which `PASS`/`ERROR` alone would not
show.
 
`dim_proveedor` is the model that had never successfully built under Airflow.
 
### Idempotency under Airflow — supersedes the §15.1 table
 
Three runs, same calendar day, same partition:
 
| | 13:37 scheduled | 13:43 manual | 14:16 manual |
|---|---|---|---|
| Rows loaded | 144,164 | 144,164 | 144,164 |
| Bytes processed | 600,096,150 | 600,096,150 | 600,096,150 |
| Watermark after | 2026-08-04 | 2026-08-04 | 2026-08-04 |
| Credentials | impersonating | impersonating | impersonating |
 
Byte-identical, not merely row-identical. A stronger artifact than the by-hand
version, because it was produced by the scheduler rather than by a person typing
the same command twice.
 
---
 
## 10. Corrections #31–#32 (Claude's, this session)
 
31. Read `airflow dags unpause` printing `is_paused True` as a failed unpause
    and prescribed a fix. The command reports pre-change state; the unpause had
    worked. See §16.4.
32. Argued `retries=0` for `dbt_build` on the grounds that "a dbt failure is
    almost always a test failure — deterministic, so a retry re-scans BigQuery
    and fails identically." **The first real `dbt_build` failure was a transient
    TLS error.** Not a test, not deterministic. The cost side was wrong too: a
    retry does not hide a genuine test failure, it fails again 60 seconds later
    and the task is still red. A real risk was priced that does not exist.
Also in the same session, though not numbered separately: `.env` was left
carrying `.env.example`'s literal `<repo>` placeholder and `:latest` tags. The
`_require()` guard checks for `$`, not `<`, so the DAG parsed clean with an
unusable image name. Caught by inspection before the first run, not by the
guard.
 
Running pattern #26–#32: still skewed toward predicting breakage, now with a
second mode — asserting a failure distribution before observing one. #32 is the
most useful correction in the project so far, because the reasoning was explicit
enough to be falsified by a single event.
 
---
 
## 11. Commands — this session
 
    cd ~/dev/secop2-elt/airflow
 
    # environment actually reaching the parser
    docker compose exec airflow-dag-processor env | rg 'HOST_ADC|GCP_PROJECT|_IMAGE'
 
    # parse check + pass condition
    docker compose exec airflow-dag-processor python /opt/airflow/dags/secop_daily.py
    docker compose exec airflow-dag-processor airflow dags list-import-errors
 
    # socket survived container recreation
    docker compose exec airflow-scheduler docker ps -q | head -1
 
    docker compose exec airflow-scheduler airflow dags unpause secop_daily
    docker compose exec airflow-scheduler airflow dags trigger secop_daily
 
Logs are bind-mounted and readable from the host, which is how the failed run
was diagnosed after `auto_remove="force"` destroyed the container:
 
    find logs -path '*dbt_build*' -name '*.log' | sort
    find logs -path '*extract_incremental*' -name '*.log' \
      | xargs rg 'loaded|watermark|credentials:'
 
`rg` is aliased to `grep` on this machine; `-E` means `--encoding` in ripgrep,
not extended-regex.
 
---
 
## 12. New open decision — the schedule fires when the laptop is off
 
`0 11 * * *` UTC is **06:00 in Bogotá**. The scheduler lives in Docker Desktop
on a personal Mac. That is close to the worst available hour: the machine is
most reliably off exactly then.
 
11:00 UTC was chosen in §12 for margin against the source republish (~08:28 UTC,
drifting ~25 min between days). Local time was never part of that decision.
 
**What happens on a missed day.** Nothing fires. On next boot, `catchup=False`
creates one run for the most recent interval, and because the window comes from
the watermark rather than `data_interval`, that single run re-extracts
everything missed — one day or five. It self-heals.
 
This is the §14.2.4 trade-off paying out for the first time against a real gap,
and it is the strongest argument available for the watermark design.
 
| Option | Cost |
|---|---|
| Leave at 11:00 UTC | Frequent missed days, each recovered on next boot. Nothing lost, but "did it run" stops being answerable from the UI |
| Move to 15:00 UTC (10:00 COT) | None identified. Still well after the republish, during hours the machine is on |
 
**Not applied.** Recorded for decision.
 
Two README lines owed regardless:
 
- The pipeline runs only while the host machine is on. Local Airflow is a
  deliberate cost choice (§ Cloud Composer, $300–400/month idle), and this is
  what it buys.
- A missed day is recovered by the next run, not lost — the watermark drives the
  window, not the schedule.
---
 
## 13. Open observation — dbt build time variance
 
| Run | `dbt_build` duration |
|---|---|
| 13:48 manual (first success) | 1m07s |
| 14:16 manual (verified run) | ~3m09s |
 
Baseline from §15.6 in-container was 56.81s. The verified run is roughly 3×
that with identical model and test counts.
 
**Unexplained.** Not investigated, and no cause is being asserted. Recorded so a
slow run three months from now has a documented baseline to compare against
rather than a vague memory.
 
---
 
## 14. Open items — start of next session
 
**Immediate:**
 
1. Commit. One commit, `feat(airflow): add secop_daily DAG` — covering
   `dags/secop_daily.py`, the `profiles.yml` `job_retries` fix, and the stale
   staging comment in `dbt_project.yml`. The profiles fix belongs in the same
   commit because the DAG's first real run is what exposed it.
2. README lines owed — the §14.8 and §15.11 lists, plus from this session:
   partial marts on failure (§16.7), the connection-dies-after-handoff pattern
   (§16.6), host-must-be-on and self-healing (§16.12).
3. Decide the schedule question in §16.12.
**Then:**
 
4. `stg_contratos` → incremental materialisation (§15.8). Before late October.
5. FastAPI on Cloud Run, reading `secop_marts` as `sa-secop-dashboard`.
6. Next.js on Vercel.
### Why `stg_contratos` incremental was not started today
 
Deliberate, and the reasons are worth keeping because the same argument will
recur:
 
- **The DAG has never run unattended.** Every run so far was triggered and
  watched. Changing the model underneath it now means the first unattended
  failure has two candidate causes — the exact rule applied to the images in
  §15.11 ("run it by hand until it works, wiring it in before that means every
  failure has two possible causes").
- **It is not a materialisation flag.** The dedup
  `qualify row_number() over (partition by id_contrato ...)` currently ranks
  across all of raw; incrementally there is nothing for a new version to
  outrank, so it becomes a `merge` on `unique_key='id_contrato'`.
- **`assert_staging_reconciles_to_raw` breaks by design** once raw is a 90-day
  window and staging is the durable copy. It has to be rewritten, not deleted,
  or the reconciliation signal that caught the 301/309 discrepancy is lost.
- **Staging stops being disposable.** Today `dbt build` rebuilds it in 11s.
  After this it holds 2015 contracts that exist nowhere else.
- **Real sequencing constraint:** the seeding full-refresh must run while raw
  still holds all 5.4M rows. Before late October. Not before tomorrow.
Honest counter-argument, recorded: "85 days of runway" is the weakest possible
reason to defer anything, and runway gets spent. If the dashboard slips and this
becomes the next session's work, that is fine. What is not fine is starting it
in the same session as the DAG, with the notes unwritten.
 
**Decisions still open, carried forward:**
 
- **Apple Silicon / platform.** Unchanged. Local builds are `linux/arm64`,
  correct for local `DockerOperator`. Anything on GCP compute needs
  `--platform linux/amd64`, or the failure is an `exec format error` that reads
  like a corrupt image.
- **A `Makefile`.** Fourth session hitting per-session re-exports. Still not the
  bottleneck.
- **Push images to Artifact Registry.** Not needed while `DockerOperator` runs
  against the local daemon. Required the moment anything runs on GCP compute —
  and that is where the platform note above bites.
- **`git` in the dbt image.** `dbt debug` still reports `1 check failed`.
  Cosmetic; `dbt_utils` comes from the Hub as a tarball. Left alone per
  correction #30. Worth one README line: `dbt debug` exits non-zero on a check
  with no functional consequence, which is reason enough not to add it to the
  DAG as a pre-flight task.
---
 
## 15. Sequence
 
    [done]   Terraform
    [done]   Python extractor + full backfill
    [done]   dbt — 6 models, 44 tests
    [done]   Airflow stack running in Docker
    [done]   Extractor image — built, idempotent, edits window verified
    [done]   dbt image — built, PASS=49 WARN=1 in the container
    [done]   The DAG — verified end to end, idempotent across three runs
    [here]   stg_contratos incremental (before late October)
    [then]   FastAPI on Cloud Run
    [then]   Next.js on Vercel

## 17. Glossary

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
| **Grain** | What exactly one row of a table represents. Choosing it wrong is not fixable by a filter |
| **Surrogate key** | An artificial single-column key (here, a hash) standing in for a composite natural key so joins stay simple |
| **NIT** | *Número de Identificación Tributaria* — Colombian tax ID. 9 digits plus a check digit |
| **DV** | *Dígito de verificación* — the modulo-11 check digit appended to a NIT. Present in ~10% of this dataset's entity IDs and absent in the rest |
| **Sentinel value** | A legal value of a column used to mean "no data" (here, `valor_pagado = 0`). Invisible to null checks, which is what makes it dangerous |
| **Reporting coverage** | What share of rows have a value recorded at all — measured and published as a metric in its own right, rather than assumed |
| **Contracting unit** | A budget-holding office that signs contracts. Many share one legal person: the SENA's single NIT covers 82 of them |
| **Comodato** | A gratuitous loan of an asset under Colombian law. No payment, by definition — so zero is correct data, not a gap |