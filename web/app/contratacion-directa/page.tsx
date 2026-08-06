import type { Metadata } from "next";

import { PageHeader } from "@/components/AppShell";
import { Card, CardFooter, CardHeader, MetricCard } from "@/components/Card";
import { DirectaCells } from "@/components/DirectaCells";
import {
  DivergenceChart,
  DivergenceChartDescription,
  widestDivergence,
} from "@/components/DivergenceChart";
import { EntityLink } from "@/components/EntityLink";
import { FilterBar, NumberField, SelectField } from "@/components/FilterBar";
import { ScopeStrip } from "@/components/ScopeStrip";
import { SortableHeader } from "@/components/SortableHeader";
import { Table, TableScroll, Td, Th, Tr } from "@/components/Table";
import { ThresholdNotice } from "@/components/ThresholdNotice";
import { DegradedState, EmptyState } from "@/components/states";
import {
  getContratacionDirecta,
  isDegraded,
  SecopApiError,
} from "@/lib/api/client";
import {
  API_DEFAULTS,
  type ContratacionDirectaOrderBy,
} from "@/lib/api/types";
import { availableYears, MIN_ANIO } from "@/lib/constants";
import { deriveFacets } from "@/lib/entity";
import { formatCount } from "@/lib/format";
import {
  buildQuery,
  readEnum,
  readPositiveInt,
  readString,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "Direct contracting",
  description:
    "What share of an entity's contracting is awarded directly rather than competitively, by count and by value?",
};

const PATH = "/contratacion-directa";

const ORDER_BY = [
  "tasa_valor",
  "tasa_contratos",
] as const satisfies readonly ContratacionDirectaOrderBy[];

const LIMIT_OPTIONS = [25, 50, 100, 200];

/**
 * The minimum the divergence hint suggests.
 *
 * A suggestion, not a recommended threshold: 1.000 is simply high enough that
 * the saturated small entities drop out and the two rates visibly separate
 * (max gap 49,5 points on 2024, against 0,0 at the default 50). The reader
 * still chooses.
 */
const DIVERGENCE_THRESHOLD_HINT = 1000;

export default async function ContratacionDirectaPage({
  searchParams,
}: PageProps<"/contratacion-directa">) {
  const params = await searchParams;
  const years = availableYears();

  const requestedAnio = readPositiveInt(params, "anio");
  // `anio` is optional here and required on Q3, and the asymmetry is the API's
  // rather than an inconsistency: this ratio takes its numerator and its
  // denominator from the same rows, so a partial year does not bias it. Q3's
  // numerator is structurally zero until November.
  const anio =
    requestedAnio !== undefined &&
    requestedAnio >= MIN_ANIO &&
    requestedAnio <= years[0]!
      ? requestedAnio
      : undefined;
  const minContratos = readPositiveInt(params, "min_contratos");
  const departamento = readString(params, "departamento");
  const orden = readString(params, "orden");
  const orderBy = readEnum(params, "order_by", ORDER_BY) ?? "tasa_valor";
  const limit = readPositiveInt(params, "limit");

  let data;
  try {
    data = await getContratacionDirecta({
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
          <PageHeader title="Direct contracting" lead={LEAD} callout={CALLOUT} />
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

  /*
    Whether this ranking can show the thing the page is about.

    Ten points, and the figure is measured on the rendered chart rather than
    picked. The plot axis is 206px, so a gap of ten points is a 21px connector
    -- the shortest line that still reads as a line rather than as one thick
    dot, and that is the entire visual claim the chart makes.

    Live figures for the default view, all years pooled: the widest gap in the
    top 25 is 4,1 points, which draws 25 dots. Raising the minimum to 1.000
    takes it to 49,5. The old code comment recorded 0,0 at the default because
    it was measured with anio=2024 rather than pooled; both are well inside the
    saturated case, which is the point.
  */
  const widest = widestDivergence(resultados);
  const saturated = resultados.length > 0 && widest < 0.1;

  return (
    <>
      <PageHeader title="Direct contracting" lead={LEAD} callout={CALLOUT} />

      <div className="mb-6">
        <FilterBar
          action={PATH}
          note="Filters apply on submit. The URL carries them, so a filtered ranking can be linked to."
        >
          <SelectField
            label="Year"
            name="anio"
            value={anio === undefined ? undefined : String(anio)}
            allLabel="All years pooled"
            options={years.map((year) => ({
              value: String(year),
              label: String(year),
            }))}
            hint="Optional here, unlike the year-end page — see the note below."
          />
          <NumberField
            label="Min. contracts"
            name="min_contratos"
            value={minContratos}
            placeholder={String(API_DEFAULTS.minContratos)}
            hint={`API default ${API_DEFAULTS.minContratos}. Three contracts, all direct, is 100 %.`}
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
              { value: "tasa_valor", label: "Rate by value" },
              { value: "tasa_contratos", label: "Rate by count" },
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

      <p className="mb-6 rounded-card border border-hairline bg-brand-50 px-4 py-3 text-caption text-brand-900">
        <span className="font-semibold">
          Pooling years is allowed here, and only here.
        </span>{" "}
        This rate draws its numerator and denominator from the same rows, so an
        incomplete year does not bias it. No rate is stored anywhere in the
        warehouse — the marts hold numerators and denominators, and the division
        happens over whichever group you asked for.
      </p>

      {/*
        The metric row answers "what came back"; the scope strip below states
        "what was asked for". They used to overlap on two of four figures --
        entities evaluated and excluded by threshold appeared in both, about
        150px apart -- which made the second block look like a repeat rather
        than like the query it describes. Splitting them by role removes the
        duplication and gives the strip something it never showed before: the
        department and level filters actually in force.
      */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Ranked here"
          value={formatCount(resultados.length)}
          detail={`of ${formatCount(scope.entidades_evaluadas - scope.entidades_excluidas_por_umbral)} entities that clear the threshold`}
        />
        <MetricCard
          label="Entities evaluated"
          value={formatCount(scope.entidades_evaluadas)}
          detail={
            scope.anio === null
              ? "all years pooled"
              : `with contracts in ${scope.anio}`
          }
        />
        <MetricCard
          label="Excluded by threshold"
          value={formatCount(scope.entidades_excluidas_por_umbral)}
          detail={`fewer than ${formatCount(scope.min_contratos)} contracts`}
        />
        <MetricCard
          label="Ranked by"
          size="word"
          value={scope.order_by === "tasa_valor" ? "Value" : "Contract count"}
          detail="both rates are shown on every row regardless"
        />
      </div>

      <div className="mb-6">
        <ScopeStrip
          items={[
            {
              label: "Year",
              value: scope.anio === null ? "All years pooled" : scope.anio,
            },
            {
              label: "Min. contracts",
              value: formatCount(scope.min_contratos),
            },
            {
              label: "Department",
              value: departamento ?? "All",
            },
            {
              label: "Government level",
              value: orden ?? "All",
            },
          ]}
          note={
            <>
              Evaluated and excluded are counted before the department and order
              filters are applied, so they stay national even when the table
              above is filtered.{" "}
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
        Stacked, not split, and the measurement is the argument.

        This was `2xl:grid-cols-4`, which is where the chart came from: below
        1536px the split never fired and the chart -- drawn for a quarter-width
        column -- was handed the full 1062px and rendered 1817px tall, 37 % of
        the page. The obvious repair was to move the breakpoint down to `xl`,
        the way Q4 has it.

        That repair is wrong here, because this table is not Q4's. Six columns,
        two of them money with a denominator underneath, and an entity name up
        to 20rem: its intrinsic width is 1027px, against the 820px a 3-of-4
        column gives it at 1440 and 882px even at 1536. There is no viewport in
        this site's range where the split leaves the table unscrolled -- so the
        original layout would have traded a stretched chart for a table that
        scrolls sideways on the page where it is the entire point.

        Full width for the table, then. The chart card below it is no longer a
        stretched sliver: @container lays it out horizontally once it has the
        room, so a full-width card gets the plot beside its legend rather than
        above it. Q4 keeps its 3:1 split, because its table measures under
        820px and genuinely fits.
      */}
      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Entities by direct-contracting rate"
            description="Both rates on every row, because they disagree. Every row links to that entity's supplier drill-down."
          />
          {saturated ? (
            <ThresholdNotice
              widest={widest}
              raiseTo={DIVERGENCE_THRESHOLD_HINT}
              currentMinimum={scope.min_contratos}
              href={`${PATH}${buildQuery(params, { min_contratos: DIVERGENCE_THRESHOLD_HINT })}`}
            />
          ) : null}
          {resultados.length === 0 ? (
            <EmptyState
              threshold={scope.min_contratos}
              thresholdLabel="The minimum contract count"
              evaluated={scope.entidades_evaluadas}
              excluded={scope.entidades_excluidas_por_umbral}
              resetHref={PATH}
            />
          ) : (
            <TableScroll label="Entities by direct-contracting rate">
              <Table>
                <thead>
                  <tr>
                    <Th className="w-10">#</Th>
                    <Th>Entity</Th>
                    <Th align="right">Direct contracts</Th>
                    <SortableHeader
                      label="Rate by count"
                      value="tasa_contratos"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="contratos_directa / contratos_total"
                    />
                    <Th align="right">Direct value</Th>
                    <SortableHeader
                      label="Rate by value"
                      value="tasa_valor"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="valor_directa / valor_total"
                    />
                  </tr>
                </thead>
                <tbody>
                  {resultados.map((entidad, index) => (
                    <Tr key={entidad.entidad_sk}>
                      <Td numeric className="text-muted">
                        {index + 1}
                      </Td>
                      <Td>
                        <EntityLink
                          entidad={entidad}
                          anio={scope.anio ?? undefined}
                        />
                      </Td>
                      <DirectaCells medida={entidad} />
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          )}
        </Card>

        <Card className="@container">
          <CardHeader
            title="Where the two rates disagree"
            description="One row per entity, both rates on a shared axis."
          />
          <DivergenceChartDescription filas={resultados} />
          <DivergenceChart filas={resultados} />
          <CardFooter>
            <a
              className="text-brand-700 underline"
              href={`https://secop-api-ukfgdstu2q-uc.a.run.app/entidades/contratacion-directa${buildQuery(params, {})}`}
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

const LEAD = (
  <p>
    What share of an entity&apos;s contracting is awarded directly, rather than
    through a competitive process — by contract count, and by value?
  </p>
);

const CALLOUT = (
  <p>
    Direct contracting is about{" "}
    <strong className="font-semibold">78 % of all Colombian contracts</strong>,
    so a high rate is normal and the signal is deviation from peers, not the
    absolute number. Both rates are published because they diverge: an entity
    can award 90 % of its contracts directly while only 1 % of its money goes
    that way, or the reverse — and those are opposite stories about the same
    entity.
  </p>
);
