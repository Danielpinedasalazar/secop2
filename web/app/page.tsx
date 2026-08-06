import Link from "next/link";

import { PageHeader } from "@/components/AppShell";
import { Card, CardHeader, MetricCard } from "@/components/Card";
import { NotReported } from "@/components/NotReported";
import { getCierreAnual, getHealth, isDegraded } from "@/lib/api/client";
import { DEFAULT_DRILLDOWN_YEAR } from "@/lib/constants";
import { formatCount, formatDateTime, formatPercent } from "@/lib/format";

/**
 * The page an interviewer lands on first.
 *
 * Both requests are settled rather than awaited in sequence: /health failing is
 * exactly the case this page has to be able to describe, so it cannot be the
 * case that takes the page down. A degraded API still gets a rendered overview
 * with an honest note in place of the live figures.
 */
export default async function OverviewPage() {
  // The year after the one on show is fetched too, so the page can say WHY it
  // is pinned using that year's live figure rather than a number typed into
  // the copy. Late value reporting lands over time; a hardcoded "4,1 %" would
  // quietly become false, which is the failure this whole site is about.
  const [healthResult, contextResult, nextYearResult] = await Promise.allSettled(
    [
      getHealth(),
      getCierreAnual({ anio: DEFAULT_DRILLDOWN_YEAR, limit: 1 }),
      getCierreAnual({ anio: DEFAULT_DRILLDOWN_YEAR + 1, limit: 1 }),
    ],
  );

  const nextYear =
    nextYearResult.status === "fulfilled" ? nextYearResult.value.scope : null;

  const health =
    healthResult.status === "fulfilled" ? healthResult.value : null;
  const scope =
    contextResult.status === "fulfilled" ? contextResult.value.scope : null;
  const degraded =
    (healthResult.status === "rejected" && isDegraded(healthResult.reason)) ||
    (contextResult.status === "rejected" && isDegraded(contextResult.reason));

  return (
    <>
      <PageHeader
        title="Colombian public procurement, four questions deep"
        lead={
          <p>
            SECOP II publishes every public contract in Colombia. This is a
            read-only view over a daily ELT pipeline that lands it in BigQuery,
            models it with dbt, and serves four questions through a FastAPI
            service on Cloud Run.
          </p>
        }
        callout={
          <p>
            One thing to carry into every page:{" "}
            <strong className="font-semibold">
              these figures describe what entities reported, not what they did.
            </strong>{" "}
            A missing value is a missing report, and it is not a zero. Wherever
            a number was not reported this site draws it as a hatched gap rather
            than filling it in — because a confident zero is a wrong answer
            where no answer exists.
          </p>
        }
      />

      {degraded ? (
        <Card className="mb-6 border-l-4 border-l-negative p-5">
          <h2 className="text-section font-semibold text-ink">
            Live figures are unavailable
          </h2>
          <p className="mt-1 max-w-prose text-body text-muted">
            The API is reporting itself as degraded, so the row counts and
            national context below are missing. The pipeline description is
            still accurate.
          </p>
        </Card>
      ) : null}

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="The pipeline"
            description="Every stage runs daily, orchestrated by Airflow. Nothing on this site is precomputed at build time."
          />
          {/*
            A grid with step numbers, not a flex row with arrows between the
            items. The arrow was rendered for every stage but the last, which is
            correct in one line and wrong the moment the row wraps: at most
            widths the third stage ended a line with an arrow pointing into the
            margin, and the reader had to work out that the sequence continued
            below. Numbering carries the order at every width, and nothing has
            to know where the line breaks.
          */}
          <ol className="grid grid-cols-2 gap-2 px-5 py-5 sm:grid-cols-3 sm:px-6 xl:grid-cols-6">
            {PIPELINE.map((stage, index) => (
              <li
                key={stage.name}
                className="min-w-0 rounded-control border border-hairline bg-page px-3 py-2.5"
              >
                <p className="text-eyebrow font-semibold uppercase text-muted">
                  {String(index + 1).padStart(2, "0")}
                </p>
                <p className="mt-1 truncate text-caption font-semibold text-ink">
                  {stage.name}
                </p>
                <p className="text-caption text-muted">{stage.detail}</p>
              </li>
            ))}
          </ol>
          <div className="border-t border-hairline px-5 py-4 sm:px-6">
            <h3 className="text-eyebrow font-semibold text-muted uppercase">
              Rows loaded by the API
            </h3>
            {health ? (
              <>
                <dl className="mt-2 flex flex-wrap gap-x-8 gap-y-2">
                  {Object.entries(health.filas).map(([table, rows]) => (
                    <div key={table}>
                      <dt className="text-caption text-muted" lang="es">
                        {table}
                      </dt>
                      <dd className="tnum text-body font-semibold text-ink">
                        {formatCount(rows)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-caption text-muted">
                  Read live from <code className="text-caption">/health</code>,
                  never hardcoded — the marts are a full daily rebuild and these
                  drift. This container loaded them at{" "}
                  <span className="tnum">
                    {formatDateTime(health.loaded_at)}
                  </span>{" "}
                  Bogotá time.
                </p>
              </>
            ) : (
              <p className="mt-2 text-body">
                <NotReported variant="block" label="The API did not answer" />
              </p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="How to read a gap"
            description="The most important convention on this site."
          />
          <div className="space-y-4 px-5 py-5">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="hatch mt-0.5 h-5 w-10 shrink-0 rounded-swatch border border-hairline"
              />
              <p className="text-caption text-muted-strong">
                A hatched block means <strong>not reported</strong>. It never
                means zero, and it never means low. It appears for every null
                value, every contract that recorded no value, the unknown
                supplier, and every entity with no median.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 h-5 w-10 shrink-0 rounded-swatch bg-brand-500"
              />
              <p className="text-caption text-muted-strong">
                Solid blue is a reported figure. The texture, not the colour, is
                what distinguishes the two — so it survives greyscale, printing,
                and colour vision deficiency.
              </p>
            </div>
            <p className="border-t border-hairline pt-4 text-caption text-muted">
              Amounts are Colombian pesos, compacted on the long scale:{" "}
              <span className="tnum">M</span> is a million and{" "}
              <span className="tnum">B</span> is a billón, 10¹². Entity, sector
              and modality names are Spanish because the source data is.
            </p>
          </div>
        </Card>
      </div>

      {scope ? (
        <div className="mb-6">
          <h2 className="mb-3 text-heading font-semibold text-ink">
            National context, {scope.anio}
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="Contracts signed"
              value={formatCount(scope.contratos_nacional)}
              detail={`across ${formatCount(scope.entidades_evaluadas)} entities`}
            />
            <MetricCard
              label="Signed in Nov–Dec"
              value={formatCount(scope.contratos_nov_dic_nacional)}
              detail="two months of the twelve"
            />
            <MetricCard
              label="Nov–Dec share, by count"
              value={
                scope.share_nacional_contratos === null ? (
                  <NotReported variant="block" />
                ) : (
                  formatPercent(scope.share_nacional_contratos)
                )
              }
              detail="below the 16,7 % those two months are by time"
            />
            <MetricCard
              label="Nov–Dec share, by value"
              value={
                scope.share_nacional_valor === null ? (
                  <NotReported variant="block" />
                ) : (
                  formatPercent(scope.share_nacional_valor)
                )
              }
              detail="the year-end effect is in contract size, not volume"
            />
          </div>
          <p className="mt-3 max-w-prose text-caption text-muted">
            Observed, not expected. These are the figures each entity&apos;s own
            Nov–Dec share has to be read against — never one against the other,
            since count and value answer different questions.
          </p>
          {/*
            Why this year is named rather than just shown. A reader who sees a
            fixed year on a live dashboard reasonably wonders whether it is a
            placeholder -- and the answer is interesting enough to be worth the
            two lines.
          */}
          <p className="mt-2 max-w-prose text-caption text-muted">
            <span className="font-semibold text-ink">Why {scope.anio}?</span>{" "}
            It is the most recent year whose values have actually landed.
            {nextYear ? (
              <>
                {" "}
                {nextYear.anio} currently reports a Nov–Dec value share of{" "}
                <span className="tnum font-medium text-ink">
                  {formatPercent(nextYear.share_nacional_valor)}
                </span>{" "}
                — late value reporting rather than a real change, and the
                API&apos;s completeness flag does not catch it, because that
                year&apos;s <em>contract count</em> share is normal at{" "}
                <span className="tnum font-medium text-ink">
                  {formatPercent(nextYear.share_nacional_contratos)}
                </span>
                .
              </>
            ) : null}{" "}
            Every year is selectable on{" "}
            <Link
              className="font-medium text-brand-700 underline"
              href={`/cierre-anual?anio=${scope.anio}`}
            >
              year-end rush
            </Link>
            .
          </p>
        </div>
      ) : null}

      <h2 className="mb-3 text-heading font-semibold text-ink">
        The four questions
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {QUESTIONS.map((question) => (
          <Link
            key={question.tag}
            href={question.href}
            className="min-w-0 rounded-card border border-hairline bg-surface p-5 shadow-card transition-[color,background-color,border-color,box-shadow] hover:border-brand-300 hover:bg-brand-50 hover:shadow-card-hover"
          >
            <p className="text-eyebrow font-semibold text-brand-700 uppercase">
              {question.tag}
            </p>
            <h3 className="mt-1.5 text-heading font-semibold text-ink">
              {question.title}
            </h3>
            <p className="mt-2 text-body text-muted">{question.body}</p>
            <p className="mt-3 text-caption text-muted-strong">
              <strong className="font-semibold">The catch: </strong>
              {question.catch}
            </p>
          </Link>
        ))}
      </div>
    </>
  );
}

const PIPELINE = [
  { name: "Socrata API", detail: "SECOP II, daily extract" },
  { name: "GCS", detail: "raw landing" },
  { name: "BigQuery", detail: "secop_raw" },
  { name: "dbt", detail: "staging → marts" },
  { name: "FastAPI", detail: "Cloud Run" },
  { name: "Next.js", detail: "this site" },
] as const;

const QUESTIONS = [
  {
    tag: "Q1 · direct contracting",
    title: "How much is awarded without competition?",
    href: "/contratacion-directa",
    body: "The share of an entity's contracting awarded directly rather than competitively, by count and by value.",
    catch:
      "direct contracting is 78 % of all Colombian contracts, so a high rate is normal. The signal is deviation from peers. Both rates are published because they diverge — 90 % of contracts and 1 % of the money is a different story from the reverse.",
  },
  {
    tag: "Q2 · supplier concentration",
    title: "Who did the money actually go to?",
    href: "/entidad",
    body: "For one entity in one year: its largest suppliers, and how concentrated its spending was.",
    catch:
      "concentration without size is meaningless — 100 % across one supplier and two contracts is noise. This is also the only page that queries the fact table live, at about 163 MiB per entity, so the list you pick from is served from memory instead.",
  },
  {
    tag: "Q3 · year-end rush",
    title: "How much is signed in the last two months?",
    href: "/cierre-anual",
    body: "The share of an entity's yearly contracting signed in November and December, against the national figure for the same year.",
    catch:
      "an entity's figure means nothing without the national one beside it, and the count share and the value share answer different questions.",
  },
  {
    tag: "Q4 · coverage and execution",
    title: "Do finished contracts record what was paid?",
    href: "/ejecucion",
    body: "Of an entity's finished contracts, the share recording any payment — and among those, the median paid-to-contracted ratio.",
    catch:
      "ranking by the median alone measures reporting discipline, not execution. An entity that never reports looks identical to one that never executed.",
  },
] as const;
