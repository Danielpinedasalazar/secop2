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
it turns out to be wrong (see section 5 — this has now happened seventeen times and the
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
dim_entidad COMPLETE (5,598 rows). dim_proveedor COMPLETE (1,201,630 rows).
Next: `fct_contratos`.**

Live in GCP: state backend, data lake bucket, 4 BigQuery datasets, 3 service accounts with
least-privilege IAM, Artifact Registry, Secret Manager container with the Socrata token loaded.
See section 7 for what each piece is and why.

`secop_raw.contratos` holds **5,457,450 rows** — the complete signed-contract history,
reconciled against the API with **zero drift**. See section 8.

`secop_staging.stg_contratos` holds **5,457,149 rows** — typed, cleaned, deduplicated, with the
entity key normalised to 9 digits. `dbt build` from a clean state: **PASS=16, WARN=0, ERROR=0**
(1 model + 15 data tests), 4.8 GiB scanned, 25.15 s wall. See section 9.

**Section 10 is new and is the most important thing to read before writing any mart SQL.**
It contains eight profiling queries run specifically to de-risk the marts. Two of them changed
decisions that were already written down as recommendations in this file, and one of them
invalidated Q4 as originally specified.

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

Immediate order of work: (1) `dim_entidad`, (2) `dim_proveedor`, (3) `fct_contratos`,
(4) `agg_entidad_modalidad`.
After that: Airflow (**explain from scratch**), then FastAPI + Next.js.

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
16. **2,166 supplier IDs (1.2% of contracts) carry more than one spelling of the name.** Mostly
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

## 11. Next steps for dbt — read this first if you are the next chat

### Where the layer stands

`stg_contratos` is built, tested, reconciled, and the NIT normalisation is in.
`dbt build` is green from clean: **PASS=16, WARN=0, ERROR=0**. **Staging is closed — nothing in
it is outstanding.** The next work is entirely in `models/marts/`, and the only thing blocking it
is step 0 below.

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

### Step 2 — build the marts in this order 

Dimensions first, then the fact, then the aggregate.

| Order | Model | Grain | Key notes |
|---|---|---|---|
| 1 | `dim_entidad` | **`(nit_entidad, nombre_entidad)`** — ~5,598 pairs, recount after the merges | Surrogate key = hash of both. Columns: `entidad_sk`, `nit_entidad`, `nit_entidad_raw`, `nombre_entidad`, `nombre_entidad_display` (junk-stripped), `departamento`, `ciudad`, `sector`, `orden`, `rama`, `unidades_por_nit`. `unique` + `not_null` on `entidad_sk` |
| 2 | `dim_proveedor` | **one row per `documento_proveedor`** — ~1,201,629 rows + 1 unknown member | Settled in 10B. Columns: `proveedor_sk`, `documento_proveedor`, `tipo_doc_proveedor`, `proveedor_adjudicado` (most frequent spelling), `nombres_por_documento`, `es_pyme`. **Never join on `proveedor_adjudicado`** — free text. **Never truncate the ID** |
| 3 | `fct_contratos` | one row per contract (5,457,149) | Partitioned monthly on `fecha_de_firma`, clustered `departamento, tipo_de_contrato, nombre_entidad`. FKs to both dimensions, tested with `relationships` |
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

### Step 4 — where incremental belongs, and the check to run first

Section 9 explains why staging stays a full rebuild. The received plan was `insert_overwrite` on
`fct_contratos`. **Measure before committing to it:**

```bash
bq query --use_legacy_sql=false --dry_run --format=prettyjson \
"SELECT * FROM \`secop2-project.secop_staging.stg_contratos\`"
```

Staging costs 4.8 GiB because it parses a JSON blob. `fct_contratos` reads **typed, clustered
columns** and will very likely scan under 1 GiB for a full rebuild. If so, incremental on the
fact table is complexity bought for a résumé line, and a sharp interviewer will notice the
arithmetic does not support it. "I measured and chose not to" is the stronger answer either way.

If the numbers do justify it, the correctness wrinkle: staging is a **full rebuild containing all
history**, so an `insert_overwrite` fact model must carry an explicit
`where fecha_de_firma >= ...` inside the `is_incremental()` branch. Without it, dynamic partition
overwrite replaces every partition on every run and you have paid for the complexity while
gaining nothing. The guard: only overwrite partitions the current run fully covers, or a complete
month gets replaced by a partial one.

`agg_entidad_modalidad` stays a full rebuild — it is small.

### Step 5 — tests to add for the marts

| Test | Where | Severity | Why |
|---|---|---|---|
| `unique` + `not_null` on the surrogate key | both dimensions | error | Grain integrity |
| `dbt_utils.expression_is_true` `length(nit_entidad)=9` | `dim_entidad` | error | The staging normalisation actually fired |
| `relationships` | `fct_contratos.entidad_sk` → `dim_entidad` | error | Orphaned fact row |
| `relationships` | `fct_contratos.proveedor_sk` → `dim_proveedor` | error | Same, supplier side |
| `dbt_utils.expression_is_true` | `fct_contratos` | **warn** | `valor_pagado <= valor_del_contrato*1.5` — **414 known rows will trip this**, so it must be `warn` or the pipeline stops on day one |
| Row-count reconciliation | `fct_contratos` vs `stg_contratos` | error | Same pattern as `assert_staging_reconciles_to_raw`. Still the most valuable test in the project |
| `accepted_range` 0–1.5 on execution rate | mart/aggregate | error | Rates outside the band mean the filter logic is wrong |
| Singular: no pre-signature statuses | `fct_contratos` | error | The 713 rows with a signature date in `Borrador`/`Cancelado`/etc. must not be counted as awarded contracts |
| Singular: coverage denominator non-zero | Q4 aggregate | error | A coverage metric computed over zero rows must fail loudly, not render as 0% |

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
```

`dbt build` is preferable to `dbt run && dbt test`: it interleaves them, so a model whose tests
fail does not have downstream models built on top of it.

### After the marts

**Airflow (step 5).** Never used — DAGs, operators, scheduler, executors, XCom, sensors and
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

**Note on entity counts in the copy:** say "~4,759 legal entities across ~5,598 contracting
units," not "6,425 entities." The 6,425 figure is the source-level name count including unsigned
contracts and pre-normalisation NITs. Getting your own headline number wrong is an avoidable way
to lose credibility in the first paragraph.

---

#### Q1 — Direct-contracting rate by entity

*Which contracting units compete for contracts, and which never do?*

| | |
|---|---|
| **Metric** | % of contracts, and % of total value, awarded via `Contratación directa` |
| **Grain** | contracting unit (`entidad_sk`), with roll-up to NIT available |
| **Columns** | `modalidad_de_contratacion`, `entidad_sk`, `nombre_entidad`, `nit_entidad`, `departamento`, `fecha_de_firma`, `valor_del_contrato` |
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
| `fct_contratos` | one row per contract (5,457,149) | Deduplicated on `id_contrato`; partitioned monthly on `fecha_de_firma`; clustered `departamento, tipo_de_contrato, nombre_entidad`; FKs to both dimensions |
| `dim_entidad` | **one row per contracting unit** (~5,598) | `entidad_sk` hash of `(nit_entidad, nombre_entidad)`; carries `unidades_por_nit` |
| `dim_proveedor` | **one row per `documento_proveedor`** (~1,201,629 + unknown member) | Settled in 10B: 99.82% of IDs carry one name. ID never truncated |
| `agg_entidad_modalidad` | contracting unit × year × modality | Pre-aggregated so the API never scans the fact table |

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
4. dbt/              staging DONE + green (PASS=16, NIT normalised); marts next
5. airflow/          NOT STARTED  ← concepts get explained from scratch here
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

## 14. Glossary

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