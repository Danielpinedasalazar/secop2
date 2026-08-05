# SECOP II — frontend

Next.js (App Router) over the [read API](../api/README.md), on Vercel. Its own
project with its own lockfile, like `api/` and `dbt/`.

Five routes, four questions, and one rule that shapes almost every decision
below: **`null` is not `0`.** Every nullable field in the API means *not
reported*, and this app never fills one in.

## Running it

```bash
cd web && npm ci && npm run dev
```

No `.env` needed — `lib/api/client.ts` falls back to the live API. Copy
`.env.example` to `.env.local` to point at a local uvicorn instead.

```bash
npm run test       # vitest, lib/ only
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
npm run build
```

## Every call is server-side, and that is not a preference

The upstream sends **no CORS headers** and answers `OPTIONS` with **405**
(verified against the live service). A browser fetch is blocked at the preflight,
and it fails as an opaque network error that names nothing.

So `lib/api/client.ts` imports `server-only`, which turns "someone imported this
into a Client Component" into a build error instead of a runtime mystery.
`SECOP_API_URL` is deliberately **not** `NEXT_PUBLIC_` — the prefix would inline
the value into the client bundle and invite exactly the call that cannot work.

`components/Nav.tsx` is the only Client Component in the app. The filter bars are
plain `<form method="get">`; the tables and charts are server-rendered SVG.

## Caching, and the two numbers behind it

```ts
fetch(url, { cache: "force-cache", next: { revalidate: 3600 } })
```

Both halves are load-bearing. In Next 16 `fetch` is **uncached by default**, and
the default additionally opts out for any request discovered after a Request-time
API is used — which every question page does, since they read `searchParams` to
drive their filters. `next.revalidate` alone would have left all of these
uncached.

Measured on the production build, same URL twice:

| request | time |
|---|---|
| first (cold Cloud Run container) | **22,06 s** |
| second (data cache hit) | **0,010 s** |

That is the whole argument. Cloud Run scales to zero, so an uncached request pays
the container's ~25 s startup load of the marts. And Q2 bills ~163 MiB of
BigQuery per call against a 50 GiB/day per-user quota — about 314 calls.

**All three revalidate values are 3600, including `/health`.** A route's
revalidation interval is the *lowest* of any fetch on it, not the value set per
call. A page calling `/health` at 300 and a ranking at 3600 built as
`Revalidate 5m`, re-fetching the ranking twelve times more often than its data
can change. Harmless on the rankings, which cost nothing — but the day someone
drops a freshness stamp onto the Q2 page, 288 drill-downs a day at 163 MiB is
46 GiB against a 50 GiB quota, and the site dies one afternoon for a reason
invisible in the diff.

## Routes

| Route | Question | Rendering |
|---|---|---|
| `/` | Overview, live row counts, national context | Static, ISR 1h |
| `/contratacion-directa` | Q1 — direct contracting, by count and by value | Dynamic |
| `/cierre-anual` | Q3 — Nov–Dec share against the national baseline | Dynamic |
| `/ejecucion` | Q4 — reporting coverage and median execution | Dynamic |
| `/entidad` | Q2 — pick an entity (memory-served, no BigQuery) | Dynamic |
| `/entidad/[entidad_sk]` | Q2 — supplier concentration, **live BigQuery** | Dynamic |

The question pages are Dynamic because they read `searchParams`; the *fetches*
underneath are still cached, which is what the table above measures.

## The rules, and where each is enforced

The point of this frontend is that a view which violates these is wrong even when
it looks right. Where possible they are enforced by a type, not by a convention
someone has to remember.

**A median never appears without its coverage and its n.** `EjecucionCells` takes
`contratos_finalizados`, `contratos_con_pago`, `cobertura_reporte` and
`ejecucion_mediana` together and emits three adjacent `<td>`s. There is no
component that renders the median alone. This mirrors `schemas.py`, where a bare
median raises `ValidationError` at construction.

**Both direct-contracting rates travel together.** `DirectaCells` requires both
rates and both numerator/denominator pairs. An entity can award 90 % of its
contracts directly while 1 % of its money goes that way; a component that could
render one rate would let a page tell half a story.

**An entity's Nov–Dec share never appears without the national one.**
`ShareVsNational` takes `share` and `nacional` together. The baseline appears
twice per column — as the yellow tick on each bar, and in words in the header,
because colour and position must not be the only carriers of a number.

**A value total never appears without `contratos_sin_valor`.** `Valor` requires
both. `SUM()` skips NULLs, so a small total and a mostly-unreported one are the
same number on screen without it.

**The unknown supplier is disclosed, never hidden and never ranked.** It keeps
its position by value — it is a real subtotal of the entity's spending — but
takes no rank number, so identified suppliers stay numbered 1, 2, 3. Its totals
show whether or not it is listed, and `incluir_desconocido` is a link.

**Scope is always visible**, including the detail that `entidades_evaluadas` and
`entidades_excluidas_por_umbral` are counted *before* the department and order
filters (`store.py:213`). Filter to one department and those stay national; the
strip says so.

**No metric is computed here that the API does not return.** One deliberate
exception, called out rather than buried: the Q1 chart's `sr-only` description
names the widest divergence in the current list. It describes what a sighted
reader can see in the picture, appears nowhere visible, and nothing ranks on it.

## "Not reported"

The most important token in the design system. Grey `#94A3B8` with a 45° hatch,
built once and imported everywhere — every null number, every
`contratos_sin_valor` segment, the unknown supplier, every null median.

Two implementations of one thing, because a `repeating-linear-gradient` cannot
fill an SVG rect and a `<pattern>` cannot fill a div: `.hatch` in `globals.css`
and `components/HatchPattern.tsx`. **They must change together.**

Texture rather than colour, so it survives greyscale, printing and colour vision
deficiency — and so it can never be mistaken for a colour meaning "low".

`/cierre-anual?anio=2026` is the clearest demonstration in the project: the
national share **by count reads 0,0 %** — a genuine reported zero, 0 of 702.542
contracts — beside a **hatched "Not reported" by value**, because that numerator
is null. Two different kinds of nothing, side by side.

## Accessibility

Audited against the rendered pages, not assumed.

- **Contrast** was measured, not assumed: a sweep walks every rendered text node
  and computes the ratio against its *composited* background, honouring ancestor
  `opacity` and colour alpha. It found that `--color-muted` was simply wrong.
  `#64748B` clears 4,5:1 on white (4,76) and on the page grey (4,55) — which is
  why it survived a palette check — and fails on **five of the seven surfaces**
  this system puts secondary text on: 4,35 on brand-50, 4,34 on the unreported
  tint, 4,38 on accent-bg, 4,20 on positive-bg, 4,08 on negative-bg. Three of
  those were found and patched one at a time before it was clear the token was
  the problem rather than the call sites. `--color-muted` is now `#5B6980`, the
  lightest step clearing 4,5:1 on all seven with headroom. Two other fixes stand
  on their own: the "not reported" em dash was `#94A3B8` at **2,56:1** and is now
  `text-muted`, with the hatch swatch carrying the token's colour identity; and
  the Q2 nav item stacked a 70 % colour alpha under a 70 % caption opacity,
  compounding to 0,49 and **4,05:1**.

  Two traps worth recording for anyone re-running this. Tailwind v4 compiles
  alpha utilities like `text-brand-100/70` to `oklab()`, which neither
  `getComputedStyle` nor a canvas `fillStyle` round-trips back to sRGB — so the
  ratio cannot be computed in the browser at all, only assumed. The sweep now
  counts unresolvable colours and reports zero. And the sweep needs layout: with
  the tab backgrounded, `getComputedStyle` reports most of the page as
  `display: none` and it silently checks 14 nodes instead of 400.

- **Charts** are `aria-hidden` with their figures given as text. The ranked table
  already holds every number a chart is drawn from, so a visually hidden
  duplicate would double the screen-reader length of the page to repeat the next
  heading's content.
- **Colour is never the sole carrier.** The hatch is a texture; the national
  baseline is a tick *and* a number in the header; sorted columns carry
  `aria-sort` plus an sr-only "sorted, highest first".
- **The table scroll container** is `role="region"` with a label and
  `tabIndex={0}`, so it can be scrolled by keyboard. A region that scrolls only
  by trackpad is unreachable without one.
- **Skip link** to `#content`, first in tab order, with `tabIndex={-1}` on
  `<main>` so focus actually lands there rather than the browser scrolling and
  leaving focus behind.
- The API's Spanish — entity names, sectors, `scope.definicion` — is marked
  `lang="es"` inside an English page, so a screen reader switches voice.

## Responsive

Verified at 1440, 1024 and 390. The page body never scrolls sideways; wide tables
scroll inside their own container.

The fix that mattered: a grid or flex item defaults to `min-width: auto` and
refuses to shrink below its content, so the card wrapping a 48rem table stayed
790px wide at 390px and `overflow-x-auto` on the inner div never got the chance
to clip. `min-w-0` on `Card` plus an explicit `grid-cols-1`. It is the most
common cause of unwanted horizontal scroll in a Tailwind layout, and the fix is
never on the element that looks too wide.

`documentElement.scrollWidth > clientWidth` is **not** a valid test for this — it
counts unclipped descendants of scroll containers and over-reports. Test whether
`scrollTo(500, 0)` actually moves `scrollX`.

Q1 and Q3 carry six columns and use `2xl:grid-cols-4`, so the table takes the
full width below 1536px with its chart beneath; Q4's five columns fit beside
their chart at `xl`. Measured, not chosen.

## Two things the API's shape forces

**No entity search.** `entidad_sk` values exist only inside ranking results, so
the department and government-level filter options are derived from the rows
currently loaded (`lib/entity.ts`) and the UI says so. Adding a lookup endpoint
was explicitly out of scope.

That constraint is real, but for a while it was allowed to become a hole in the
dashboard: Q2 had no entry point, appeared nowhere in the nav, and the sidebar
still called itself "the four questions". `/entidad` fixes it without inventing
anything — it borrows a list from the Q1 endpoint, which is served from the
API's memory. **Browsing for an entity bills no BigQuery at all**; only opening
one runs the ~163 MiB query. The alternative, pointing Q2 at a hardcoded
"featured" entity, would have been arbitrary and would have spent that on every
idle click of the nav.

Note there is deliberately **no `app/entidad/loading.tsx`**. A loading file at
that segment would wrap the `[entidad_sk]` child too, and that child depends on
not streaming before its key check — see the status-code trap below. Both pages
put their Suspense boundary inside the page instead.

**Q4 has no year, so its drill-down links carry the site default.** The API
refuses to default `anio` precisely so the chosen year is visible in the URL; row
links honour that by writing it into the href (`/entidad/[sk]?anio=2024`) rather
than applying one invisibly. `DEFAULT_DRILLDOWN_YEAR` is 2024 because 2026 is
partial and 2025's national value share reads 4,1 % against 26–32 % in 2022–24 —
late value reporting rather than a real change.

## A status-code trap worth knowing

`/entidad/zzzz` returned **200 with not-found content**. `loading.tsx` wraps the
whole route segment, so the response begins streaming — headers flushed, 200 sent
— before the page component runs, and a later `notFound()` can only change the
body.

The fix was to move the Suspense boundary *inside* the page so the key-shape
check runs before anything is written. Malformed keys now answer a real 404, and
a 32-character non-hex key is rejected in **5 ms** without waking the API.

What this does not fix: a well-formed key `dim_entidad` does not contain. That is
only discoverable from the API's 404, which arrives inside the boundary, so it
renders the not-found page under a 200. Fixing it too would mean giving up
streaming on the one page where a ~25 s wait is plausible.

## Deploying to Vercel

Import the repo and set **Root Directory to `web/`** — this is a Python monorepo
and Vercel will otherwise try to build from the root. Everything else is in
`vercel.json`.

`SECOP_API_URL` is optional; without it the client uses the live URL. Set it (as
a plain, non-public env var) to point a preview deployment at a different API.

**Region:** deliberately not pinned in `vercel.json`. Every page render calls
Cloud Run in `us-central1`, so a US-east function region keeps the round trip
short — but `regions` is plan-gated, and a config that breaks a Hobby deploy is
worse than a default that is 20 ms slower. Set it in project settings if the plan
allows.

**No Content-Security-Policy.** Next injects inline bootstrap scripts, so a
useful CSP needs per-request nonces through `proxy.ts` (Next 16's rename of
middleware). Added without them it either breaks the app or is neutered with
`'unsafe-inline'` until it protects nothing. This site has no auth, no user input
and no third-party scripts. The other four security headers are set in
`next.config.ts` rather than `vercel.json`, so they apply in `next dev` too — a
header that exists only in production is a header nobody tests.

## Layout

```
app/
  page.tsx                    overview
  contratacion-directa/       Q1  ┐
  cierre-anual/               Q3  ├ page + loading + error
  ejecucion/                  Q4  ┘
  entidad/                    Q2  index: pick an entity (no BigQuery)
  entidad/[entidad_sk]/       Q2  page + error (no loading — see above)
components/
  NotReported.tsx HatchPattern.tsx   the "not reported" token, both halves
  EjecucionCells.tsx DirectaCells.tsx CierreCells.tsx Valor.tsx
                                     the rules, as types
  CoverageGauge.tsx DivergenceChart.tsx ShareVsNational.tsx ShareBar.tsx
                                     the four supporting visuals
lib/
  api/client.ts               the only module that knows the base URL
  api/types.ts                hand-written from /openapi.json
  format.ts                   es-CO number, currency and date formatting
  format.test.ts              38 tests
```

## Why the formatters are hand-rolled

`Intl.NumberFormat('es-CO', { notation: 'compact' })` is inconsistent at 10⁹:
`4_623_781_606` formats as `"4623,78 M"` while `972_027_205_599` formats as
`"972,03 mil M"` — two rows of the same column in different scales. So the tier
ladder is ours (`M` = 10⁶, `mil M` = 10⁹, `B` = 10¹², the Colombian long scale)
and Intl is used only for the digits and the decimal comma.

The tests enforce the rule that matters: every numeric formatter returns the
marker for `null`/`undefined`/`NaN`/`Infinity` and never emits a `0` or `NaN`
token — and the converse, that a *reported* zero renders `$0`, `0,0 %`, `0`.
Adding a formatter without a null path fails there rather than in a ranking.
