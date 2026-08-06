import type { Metadata } from "next";

import { PageHeader } from "@/components/AppShell";
import { Card, CardFooter, CardHeader, MetricCard } from "@/components/Card";
import { CierreCells } from "@/components/CierreCells";
import { EntityLink } from "@/components/EntityLink";
import { FilterBar, NumberField, SelectField } from "@/components/FilterBar";
import { NotReported } from "@/components/NotReported";
import { ScopeStrip } from "@/components/ScopeStrip";
import { NationalBaselineLabel } from "@/components/ShareVsNational";
import { SortableHeader } from "@/components/SortableHeader";
import { Table, TableScroll, Td, Th, Tr } from "@/components/Table";
import { DegradedState, EmptyState } from "@/components/states";
import { getCierreAnual, isDegraded, SecopApiError } from "@/lib/api/client";
import { API_DEFAULTS, type CierreAnualOrderBy } from "@/lib/api/types";
import {
  availableYears,
  DEFAULT_DRILLDOWN_YEAR,
  MIN_ANIO,
} from "@/lib/constants";
import { deriveFacets } from "@/lib/entity";
import { formatCount, formatPercent, isReported } from "@/lib/format";
import {
  buildQuery,
  readEnum,
  readPositiveInt,
  readString,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "Year-end rush",
  description:
    "What share of an entity's yearly contracting is signed in November and December, against the national figure for the same year?",
};

const PATH = "/cierre-anual";

const ORDER_BY = [
  "share_valor",
  "share_contratos",
] as const satisfies readonly CierreAnualOrderBy[];

const LIMIT_OPTIONS = [25, 50, 100, 200];

/** Two months out of twelve. Calendar arithmetic, not a figure from the API. */
const TIME_SHARE = 2 / 12;

export default async function CierreAnualPage({
  searchParams,
}: PageProps<"/cierre-anual">) {
  const params = await searchParams;
  const years = availableYears();

  // `anio` is required by the API and has no default, because the national
  // baseline must be per-year: pooling drags in the current year, whose Nov–Dec
  // numerator is structurally zero against a year-to-date denominator. The page
  // supplies a year rather than erroring, and puts it in the selector so it is
  // never implicit.
  const requested = readPositiveInt(params, "anio");
  const anio =
    requested !== undefined && requested >= MIN_ANIO && requested <= years[0]!
      ? requested
      : DEFAULT_DRILLDOWN_YEAR;
  const minContratos = readPositiveInt(params, "min_contratos");
  const departamento = readString(params, "departamento");
  const orden = readString(params, "orden");
  const orderBy = readEnum(params, "order_by", ORDER_BY) ?? "share_valor";
  const limit = readPositiveInt(params, "limit");

  let data;
  try {
    data = await getCierreAnual({
      anio,
      min_contratos: minContratos,
      departamento,
      orden,
      order_by: orderBy,
      limit,
    });
  } catch (error) {
    if (isDegraded(error)) {
      return (
        <>
          <PageHeader title="Year-end rush" lead={LEAD} callout={CALLOUT} />
          <DegradedState
            detail={error instanceof SecopApiError ? error.detail : undefined}
          />
        </>
      );
    }
    throw error;
  }

  const { scope, resultados } = data;
  const facets = deriveFacets(resultados);

  return (
    <>
      <PageHeader title="Year-end rush" lead={LEAD} callout={CALLOUT} />

      {/*
        anio_incompleto is derived from the data -- no entity in the country
        recorded a Nov–Dec contract that year -- never from a check against the
        clock. Shown before anything else, because every share on the page is
        structurally zero rather than low, and a reader who scrolls past this
        will read the table as a finding.
      */}
      {scope.anio_incompleto ? (
        <div className="mb-6 rounded-card border border-negative border-l-4 bg-negative-bg px-5 py-4">
          <h2 className="text-section font-semibold text-ink">
            {scope.anio} has not reached November
          </h2>
          <p className="mt-1 max-w-prose text-body text-muted-strong">
            No entity in the country recorded a November or December contract in{" "}
            {scope.anio}, so every share below is{" "}
            <strong className="font-semibold">structurally zero, not low</strong>
            . The numerator does not exist yet; the denominator is accumulating.
            Nothing on this page is comparable to a completed year.
          </p>
        </div>
      ) : null}

      <div className="mb-6">
        <FilterBar
          action={PATH}
          note="Filters apply on submit. The URL carries them, so a filtered ranking can be linked to."
        >
          <SelectField
            label="Year"
            name="anio"
            value={String(scope.anio)}
            options={years.map((year) => ({
              value: String(year),
              label: String(year),
            }))}
            hint="Required by the API — the national baseline is computed per year."
          />
          <NumberField
            label="Min. contracts"
            name="min_contratos"
            value={minContratos}
            placeholder={String(API_DEFAULTS.minContratos)}
            hint={`API default ${API_DEFAULTS.minContratos}.`}
          />
          <SelectField
            label="Department"
            name="departamento"
            value={departamento}
            allLabel="All departments"
            options={facets.departamentos.map((value) => ({
              value,
              label: value,
            }))}
            hint="Options come from the rows currently loaded — there is no lookup endpoint."
          />
          <SelectField
            label="Government level"
            name="orden"
            value={orden}
            allLabel="All levels"
            options={facets.ordenes.map((value) => ({ value, label: value }))}
          />
          <SelectField
            label="Sort by"
            name="order_by"
            value={orderBy}
            options={[
              { value: "share_valor", label: "Share by value" },
              { value: "share_contratos", label: "Share by count" },
            ]}
          />
          <SelectField
            label="Rows"
            name="limit"
            value={limit === undefined ? undefined : String(limit)}
            options={LIMIT_OPTIONS.map((value) => ({
              value: String(value),
              label: String(value),
            }))}
            allLabel={`${API_DEFAULTS.limit} (default)`}
          />
        </FilterBar>
      </div>

      {/*
        The national baselines lead the page rather than sitting in a footnote.
        Rule: an entity's share never appears without the national share for the
        same year -- so the two figures every row is measured against are the
        first numbers on the page, and they are repeated on each row as the
        yellow tick.
      */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label={`National share ${scope.anio}, by count`}
          value={
            isReported(scope.share_nacional_contratos) ? (
              formatPercent(scope.share_nacional_contratos)
            ) : (
              <NotReported variant="block" />
            )
          }
          detail={`${formatCount(scope.contratos_nov_dic_nacional)} of ${formatCount(scope.contratos_nacional)} contracts`}
        />
        <MetricCard
          label={`National share ${scope.anio}, by value`}
          value={
            isReported(scope.share_nacional_valor) ? (
              formatPercent(scope.share_nacional_valor)
            ) : (
              <NotReported variant="block" />
            )
          }
          detail="the year-end effect is in contract size, not volume"
        />
        <MetricCard
          label="Ranked here"
          value={formatCount(resultados.length)}
          detail={`of ${formatCount(scope.entidades_evaluadas - scope.entidades_excluidas_por_umbral)} entities that clear the threshold`}
        />
        <MetricCard
          label="Excluded by threshold"
          value={formatCount(scope.entidades_excluidas_por_umbral)}
          detail={`fewer than ${formatCount(scope.min_contratos)} contracts in ${scope.anio}, of ${formatCount(scope.entidades_evaluadas)} evaluated`}
        />
      </div>

      {/*
        Same split as Q1: the metric row is what came back, the strip is what
        was asked for. `Excluded by threshold` appeared in both and sat about
        150px from its own duplicate, so the strip read as a repeat rather than
        as the query behind it. Entities evaluated moves into the excluded
        card's detail, where it is the denominator that figure needs anyway.
      */}
      <div className="mb-6">
        <ScopeStrip
          items={[
            { label: "Year", value: scope.anio },
            {
              label: "Min. contracts",
              value: formatCount(scope.min_contratos),
            },
            { label: "Department", value: departamento ?? "All" },
            { label: "Government level", value: orden ?? "All" },
            {
              label: "Ordered by",
              value:
                scope.order_by === "share_valor"
                  ? "Share by value"
                  : "Share by count",
            },
          ]}
          note={
            <>
              The national shares are observed for {scope.anio}, never pooled
              across years and never a target. Evaluated and excluded are
              counted before the department and order filters.{" "}
              {departamento || orden ? (
                <span className="font-medium text-ink">
                  A filter is active — the row count in the table is the
                  filtered figure.
                </span>
              ) : null}
            </>
          }
        />
      </div>

      {/*
        Stacked, for the reason Q1 is -- see the comment there. This table is
        the wider of the two at 1102px intrinsic, against the 882px a 3-of-4
        column would give it even at 1536, so the split it used to declare had
        no viewport where it worked. The baseline card below lays itself out
        horizontally on its own container query once it has the width.
      */}
      <div className="space-y-6">
        <Card>
          <CardHeader
            title={`Entities by November–December share, ${scope.anio}`}
            description="The yellow tick on each bar is the national share for the same year. A bar that stops short of it is below the national figure, not low in any absolute sense."
          />
          {resultados.length === 0 ? (
            <EmptyState
              threshold={scope.min_contratos}
              thresholdLabel="The minimum contract count"
              evaluated={scope.entidades_evaluadas}
              excluded={scope.entidades_excluidas_por_umbral}
              resetHref={`${PATH}?anio=${scope.anio}`}
            />
          ) : (
            <TableScroll
              label={`Entities by November–December share, ${scope.anio}`}
            >
              <Table>
                <thead>
                  <tr>
                    <Th className="w-10">#</Th>
                    <Th>Entity</Th>
                    <Th align="right">Nov–Dec contracts</Th>
                    <SortableHeader
                      label="Share by count"
                      value="share_contratos"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="contratos_nov_dic / contratos_anio"
                    >
                      <NationalBaselineLabel
                        nacional={scope.share_nacional_contratos}
                      />
                    </SortableHeader>
                    <Th align="right">Nov–Dec value</Th>
                    <SortableHeader
                      label="Share by value"
                      value="share_valor"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="valor_nov_dic / valor_anio"
                    >
                      <NationalBaselineLabel
                        nacional={scope.share_nacional_valor}
                      />
                    </SortableHeader>
                  </tr>
                </thead>
                <tbody>
                  {resultados.map((entidad, index) => (
                    <Tr key={entidad.entidad_sk}>
                      <Td numeric className="text-muted">
                        {index + 1}
                      </Td>
                      <Td>
                        <EntityLink entidad={entidad} anio={scope.anio} />
                      </Td>
                      {/*
                        The national baselines are passed into every row. The
                        component's props require them, so an entity share
                        cannot be rendered without the figure it has to be read
                        against.
                      */}
                      <CierreCells medida={entidad} nacional={scope} />
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          )}
        </Card>

        <Card className="@container">
          <CardHeader
            title="The baseline, and why it is not 16,7 %"
            description="Two months are a sixth of the year by time. Procurement is not spread evenly across months, so time-share is not the null hypothesis either."
          />
          <div className="px-5 py-5 @lg:flex @lg:items-start @lg:gap-8 sm:px-6">
            <div className="space-y-5 @lg:w-[22rem] @lg:shrink-0">
              <BaselineBar
                label="By contract count"
                share={scope.share_nacional_contratos}
              />
              <BaselineBar label="By value" share={scope.share_nacional_valor} />
            </div>
            <p className="mt-5 max-w-prose border-t border-hairline pt-4 text-caption text-muted @lg:mt-0 @lg:border-t-0 @lg:pt-0">
              Nationally the count share runs <em>below</em> the sixth of the
              year those two months represent, while the value share runs far
              above it. The year-end effect is in how large the contracts are,
              not how many are signed — which is why both are published and
              neither substitutes for the other.
            </p>
          </div>
          <CardFooter>
            <a
              className="text-brand-700 underline"
              href={`https://secop-api-ukfgdstu2q-uc.a.run.app/entidades/cierre-anual${buildQuery(params, { anio: scope.anio })}`}
              rel="noreferrer noopener"
              target="_blank"
            >
              See the raw API response for this view
            </a>
          </CardFooter>
        </Card>
      </div>
    </>
  );
}

/** A national share against the two-months-by-time marker. */
function BaselineBar({
  label,
  share,
}: {
  label: string;
  share: number | null;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-caption text-muted">{label}</span>
        <span className="tnum text-body font-semibold text-ink">
          {isReported(share) ? formatPercent(share) : <NotReported />}
        </span>
      </div>
      <svg
        aria-hidden="true"
        viewBox="0 0 100 10"
        preserveAspectRatio="none"
        className="mt-1.5 h-2.5 w-full"
      >
        <rect width="100" height="10" rx="3" fill="var(--color-hairline)" />
        {isReported(share) ? (
          <rect
            width={Math.max(0, Math.min(1, share)) * 100}
            height="10"
            rx="3"
            fill="var(--color-brand-700)"
          />
        ) : null}
        <rect
          x={TIME_SHARE * 100 - 0.6}
          width="1.2"
          height="10"
          fill="var(--color-accent-fg)"
        />
      </svg>
      <p className="mt-1 text-caption text-muted">
        marker at 16,7 % — two months of twelve
      </p>
    </div>
  );
}

const LEAD = (
  <p>
    What share of an entity&apos;s yearly contracting is signed in November and
    December — the last two months before budgets expire?
  </p>
);

const CALLOUT = (
  <p>
    An entity&apos;s figure is meaningless without the national one beside it,
    so both appear on every row. And the two national figures disagree sharply:
    in 2024, <strong className="font-semibold">11,65 % of contracts</strong> but{" "}
    <strong className="font-semibold">28,25 % of value</strong> were signed in
    those two months. The year-end effect is in contract <em>size</em>, not
    contract volume.
  </p>
);
