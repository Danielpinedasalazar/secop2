import type { Metadata } from "next";

import { PageHeader } from "@/components/AppShell";
import { Card, CardFooter, CardHeader, MetricCard } from "@/components/Card";
import { UniverseGauge } from "@/components/CoverageGauge";
import { EjecucionCells } from "@/components/EjecucionCells";
import { EntityLink } from "@/components/EntityLink";
import {
  FilterBar,
  NumberField,
  SelectField,
} from "@/components/FilterBar";
import { NotReported } from "@/components/NotReported";
import { ScopeStrip } from "@/components/ScopeStrip";
import { SortableHeader } from "@/components/SortableHeader";
import { Table, TableScroll, Td, Th, Tr } from "@/components/Table";
import { DegradedState, EmptyState } from "@/components/states";
import { getEjecucion, isDegraded, SecopApiError } from "@/lib/api/client";
import { API_DEFAULTS, type EjecucionOrderBy } from "@/lib/api/types";
import { deriveFacets } from "@/lib/entity";
import { formatCount, formatPercent } from "@/lib/format";
import {
  buildQuery,
  readEnum,
  readPositiveInt,
  readString,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "Reporting coverage & execution",
  description:
    "Of an entity's finished contracts, what share record any payment — and among those, what is the median paid-to-contracted ratio?",
};

const PATH = "/ejecucion";

const ORDER_BY = [
  "ejecucion_mediana",
  "cobertura_reporte",
] as const satisfies readonly EjecucionOrderBy[];

/**
 * The page leads with the median, while the API defaults to coverage.
 *
 * A deliberate divergence, stated in the UI rather than hidden. The argument
 * this page makes is that ranking by median measures reporting discipline, and
 * you have to see the ranking to see it: sorted by coverage, the offending rows
 * are not near the top. Every sort link writes the value into the URL, so the
 * ordering is never implicit once the reader touches it.
 */
const DEFAULT_ORDER_BY: EjecucionOrderBy = "ejecucion_mediana";

const LIMIT_OPTIONS = [25, 50, 100, 200];

export default async function EjecucionPage({
  searchParams,
}: PageProps<"/ejecucion">) {
  const params = await searchParams;

  const minFinalizados = readPositiveInt(params, "min_contratos_finalizados");
  const departamento = readString(params, "departamento");
  const orden = readString(params, "orden");
  const orderBy = readEnum(params, "order_by", ORDER_BY) ?? DEFAULT_ORDER_BY;
  const limit = readPositiveInt(params, "limit");

  let data;
  try {
    data = await getEjecucion({
      min_contratos_finalizados: minFinalizados,
      departamento,
      orden,
      order_by: orderBy,
      limit,
    });
  } catch (error) {
    // 503 gets its own state; anything else is a real fault and belongs to
    // error.tsx, which can offer a retry. Swallowing both here would turn a
    // broken deploy into a page that looks merely empty.
    if (isDegraded(error)) {
      return (
        <>
          <PageHeader
            title="Reporting coverage & execution"
            lead={LEAD}
            callout={CALLOUT}
          />
          <DegradedState
            detail={
              error instanceof SecopApiError ? error.detail : undefined
            }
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
      <PageHeader
        title="Reporting coverage & execution"
        lead={LEAD}
        callout={CALLOUT}
      />

      <div className="mb-6">
        <FilterBar
          action={PATH}
          note="Filters apply on submit. The URL carries them, so a filtered ranking can be linked to."
        >
          <NumberField
            label="Min. finished contracts"
            name="min_contratos_finalizados"
            value={minFinalizados}
            placeholder={String(API_DEFAULTS.minContratosFinalizados)}
            hint={`API default ${API_DEFAULTS.minContratosFinalizados}. The real minimum in the data is 1.`}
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
            hint="The API field is `orden`; its values are Spanish."
          />
          <SelectField
            label="Sort by"
            name="order_by"
            value={orderBy}
            options={[
              { value: "ejecucion_mediana", label: "Median execution" },
              { value: "cobertura_reporte", label: "Reporting coverage" },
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
        No year filter, and the absence is stated rather than left as an
        oversight. agg_entidad_ejecucion has no year dimension because medians
        do not roll up: a median per year cannot be combined into a multi-year
        one, so the mart is built at exactly the grain it is published at. The
        API answers 400 for `anio`, and EjecucionParams has no field for it.
      */}
      <p className="mb-6 rounded-card border border-hairline bg-accent-bg px-4 py-3 text-caption text-accent-fg">
        <span className="font-semibold">There is no year filter here, by design.</span>{" "}
        This metric is a median, and medians do not roll up — yearly medians
        cannot be combined into a multi-year one. The mart is built at entity
        grain for that reason, and the API rejects a year parameter rather than
        answering it with a plausible wrong number.
      </p>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Ranked here"
          value={formatCount(resultados.length)}
          detail={`of ${formatCount(scope.entidades_evaluadas - scope.entidades_excluidas_por_umbral)} entities that clear the threshold`}
        />
        <MetricCard
          label="Excluded by threshold"
          value={formatCount(scope.entidades_excluidas_por_umbral)}
          detail={`fewer than ${formatCount(scope.min_contratos_finalizados)} finished contracts, of ${formatCount(scope.entidades_evaluadas)} evaluated`}
        />
        <MetricCard
          label="No payment reported"
          value={formatCount(scope.entidades_sin_pago_reportado)}
          detail="entities in the mart with no median at all"
          emphasis="unreported"
        />
        <MetricCard
          label="Universe covered"
          value={
            scope.cobertura_del_universo === null ? (
              <NotReported variant="block" />
            ) : (
              formatPercent(scope.cobertura_del_universo)
            )
          }
          detail={`${formatCount(scope.entidades_en_alcance)} of ${formatCount(scope.entidades_en_dim)} entities`}
        />
      </div>

      <div className="mb-6">
        <ScopeStrip
          definition={scope.definicion}
          items={[
            {
              label: "Min. finished contracts",
              value: formatCount(scope.min_contratos_finalizados),
            },
            { label: "Department", value: departamento ?? "All" },
            { label: "Government level", value: orden ?? "All" },
            {
              label: "Ordered by",
              value:
                scope.order_by === "ejecucion_mediana"
                  ? "Median execution"
                  : "Reporting coverage",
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
        Stacked, like Q1 and Q3, and this page is the one the rule was hardest
        on. Its 3:1 split genuinely fit at 1440 -- the table measures 822px
        against the 820px it was given, which is why the earlier comment here
        recorded a pass. Two pixels is not a fit. At 1280 the same split hands
        it 700px and the ranking scrolls sideways on a common laptop.

        So all three ranking pages now stack, on one rule rather than three
        different breakpoints: these tables are 822-1102px intrinsic and no
        3-of-4 column in this site's range holds them. The companion card lays
        itself out horizontally on a container query once it has the width.
      */}
      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Entities by execution and coverage"
            description="Every row links to that entity's supplier drill-down. Sorting re-queries the API, so the ranking is always the top of the whole set — not a re-sort of the rows on screen."
          />
          {resultados.length === 0 ? (
            <EmptyState
              threshold={scope.min_contratos_finalizados}
              thresholdLabel="The minimum finished-contract count"
              evaluated={scope.entidades_evaluadas}
              excluded={scope.entidades_excluidas_por_umbral}
              resetHref={PATH}
            />
          ) : (
            <TableScroll label="Entities by execution and coverage">
              <Table>
                <thead>
                  <tr>
                    <Th className="w-12">#</Th>
                    <Th>Entity</Th>
                    <Th align="right">Finished contracts</Th>
                    <SortableHeader
                      label="Reporting coverage"
                      value="cobertura_reporte"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="Share of finished contracts that record any payment"
                    />
                    <SortableHeader
                      label="Median execution"
                      value="ejecucion_mediana"
                      current={scope.order_by}
                      params={params}
                      pathname={PATH}
                      hint="Median paid / contracted, over the reporting subset only"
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
                        <EntityLink entidad={entidad} />
                      </Td>
                      {/*
                        One component emits all three cells. Its props type
                        requires the median, the coverage and the denominator
                        together, so there is no way to render the median on
                        its own -- the same rule schemas.py enforces on the API
                        side, where a bare median fails at construction.
                      */}
                      <EjecucionCells medida={entidad} />
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          )}
        </Card>

        <Card className="@container">
          <CardHeader
            title="What this page covers"
            description="A ranking cannot show the entities missing from it. These two bars can."
          />
          <UniverseGauge
            entidadesEnAlcance={scope.entidades_en_alcance}
            entidadesEnDim={scope.entidades_en_dim}
            coberturaDelUniverso={scope.cobertura_del_universo}
            entidadesSinPagoReportado={scope.entidades_sin_pago_reportado}
          />
          <CardFooter>
            <a
              className="text-brand-700 underline"
              href={`https://secop-api-ukfgdstu2q-uc.a.run.app/entidades/ejecucion${buildQuery(params, {})}`}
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
    Of an entity&apos;s finished contracts, what share record any payment at all
    — and among those, what is the median paid-to-contracted ratio?
  </p>
);

const CALLOUT = (
  <p>
    The obvious ranking, by execution rate alone, measures{" "}
    <strong className="font-semibold">reporting discipline</strong>, not
    execution: an entity that never reports a payment looks identical to one
    that never executed. In the API&apos;s own measurements the top three
    entities by median all scored 100 % while reporting on 96,4 %, 70,4 % and{" "}
    <strong className="font-semibold">37,6 %</strong> of their finished
    contracts. So the coverage and the contract count travel with every median
    here.
  </p>
);
