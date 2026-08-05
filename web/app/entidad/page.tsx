import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/AppShell";
import { Card, CardHeader } from "@/components/Card";
import { FilterBar, NumberField, SelectField } from "@/components/FilterBar";
import { Table, TableScroll, Td, Th } from "@/components/Table";
import { ValorCell } from "@/components/Valor";
import { DegradedState, EmptyState } from "@/components/states";
import {
  getContratacionDirecta,
  isDegraded,
  SecopApiError,
} from "@/lib/api/client";
import {
  availableYears,
  DEFAULT_DRILLDOWN_YEAR,
  entityHref,
  MIN_ANIO,
} from "@/lib/constants";
import { deriveFacets, entityName, entitySubtitle } from "@/lib/entity";
import { formatCount } from "@/lib/format";
import { readPositiveInt, readString } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "Supplier concentration",
  description:
    "Pick an entity to see who its money went to in a given year, and how concentrated its spending was.",
};

const PATH = "/entidad";

/**
 * A starting point for Q2, not a fifth question.
 *
 * Q2 needs an `entidad_sk` and there is no entity search or list endpoint, so
 * for a long time this route did not exist and the drill-down was reachable
 * only by clicking a ranking row. That is a true description of the API and a
 * bad description of a dashboard: one of the four advertised questions had no
 * entry point, which reads as a missing feature rather than as a constraint.
 *
 * So this page borrows the list from Q1. That endpoint is served from the API's
 * memory and costs nothing -- crucially, it is NOT the expensive drill-down, so
 * browsing for an entity bills no BigQuery at all. Only clicking through does.
 *
 * The alternative was linking Q2 to one hardcoded "featured" entity, which
 * would be arbitrary and would spend ~163 MiB every time someone clicked the
 * nav out of curiosity.
 */
const DEFAULT_MIN_CONTRATOS = 1000;

export default async function EntidadIndexPage({
  searchParams,
}: PageProps<"/entidad">) {
  const params = await searchParams;
  const years = availableYears();

  const requested = readPositiveInt(params, "anio");
  const anio =
    requested !== undefined && requested >= MIN_ANIO && requested <= years[0]!
      ? requested
      : DEFAULT_DRILLDOWN_YEAR;
  const minContratos =
    readPositiveInt(params, "min_contratos") ?? DEFAULT_MIN_CONTRATOS;
  const departamento = readString(params, "departamento");

  return (
    <>
      <PageHeader
        title="Supplier concentration"
        lead={LEAD}
        callout={CALLOUT}
      />

      {/*
        Suspense inside the page rather than an app/entidad/loading.tsx. A
        loading file at this segment would wrap the [entidad_sk] child too, and
        that child depends on NOT streaming before its key check -- a segment
        loading file there is exactly what made a bad key answer 200 instead of
        404.
      */}
      <Suspense
        key={`${anio}:${minContratos}:${departamento ?? ""}`}
        fallback={
          <div
            aria-busy="true"
            aria-live="polite"
            className="h-[28rem] animate-pulse rounded-card bg-hairline"
          >
            <span className="sr-only">Loading entities…</span>
          </div>
        }
      >
        <EntidadList
          anio={anio}
          minContratos={minContratos}
          departamento={departamento}
        />
      </Suspense>
    </>
  );
}

async function EntidadList({
  anio,
  minContratos,
  departamento,
}: {
  anio: number;
  minContratos: number;
  departamento: string | undefined;
}) {
  let data;
  try {
    data = await getContratacionDirecta({
      anio,
      min_contratos: minContratos,
      departamento,
      limit: 100,
    });
  } catch (error) {
    if (isDegraded(error)) {
      return (
        <DegradedState
          detail={error instanceof SecopApiError ? error.detail : undefined}
        />
      );
    }
    throw error;
  }

  const { scope, resultados } = data;
  const facets = deriveFacets(resultados);

  return (
    <>
      {/*
        Inside the boundary, not above it: the department options are derived
        from the rows this request returned (there is no lookup endpoint), so
        the control cannot be rendered before the data it describes.
      */}
      <div className="mb-6">
        <FilterBar
          action={PATH}
          note="Narrowing this list costs nothing — only opening an entity queries the fact table."
        >
          <SelectField
            label="Year"
            name="anio"
            value={String(scope.anio ?? anio)}
            options={availableYears().map((year) => ({
              value: String(year),
              label: String(year),
            }))}
            hint="Carried into the drill-down; concentration is a year-scoped question."
          />
          <NumberField
            label="Min. contracts"
            name="min_contratos"
            value={scope.min_contratos}
            placeholder={String(DEFAULT_MIN_CONTRATOS)}
            hint="Defaults high: concentration across a handful of contracts is noise."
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
            hint="Options come from the rows currently loaded."
          />
        </FilterBar>
      </div>

      <Card>
        <CardHeader
          title={`Entities with ${formatCount(scope.min_contratos)}+ contracts in ${scope.anio}`}
          description={
            <>
              {formatCount(resultados.length)} shown. Ordered by
              direct-contracting rate, because that is the ordering the
              underlying endpoint offers — there is no ranking by size.
              {facets.departamentos.length > 0 ? (
                <> Departments present here: {facets.departamentos.length}.</>
              ) : null}
            </>
          }
        />

        {resultados.length === 0 ? (
          <EmptyState
            threshold={scope.min_contratos}
            thresholdLabel="The minimum contract count"
            evaluated={scope.entidades_evaluadas}
            excluded={scope.entidades_excluidas_por_umbral}
            resetHref={PATH}
          />
        ) : (
          <TableScroll label="Entities available for supplier drill-down">
            <Table>
              <thead>
                <tr>
                  <Th>Entity</Th>
                  <Th align="right">Contracts</Th>
                  <Th align="right">Total value</Th>
                  <Th align="right">
                    <span className="sr-only">Open drill-down</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {resultados.map((entidad) => {
                  const subtitle = entitySubtitle(entidad);
                  return (
                    <tr key={entidad.entidad_sk} className="hover:bg-brand-50">
                      <Td>
                        <Link
                          href={entityHref(entidad.entidad_sk, anio)}
                          className="group block max-w-[26rem]"
                        >
                          <span
                            lang="es"
                            className="block truncate text-body font-medium text-brand-700 group-hover:underline"
                            title={entityName(entidad)}
                          >
                            {entityName(entidad)}
                          </span>
                          {subtitle ? (
                            <span
                              lang="es"
                              className="block truncate text-caption text-muted"
                            >
                              {subtitle}
                            </span>
                          ) : null}
                        </Link>
                      </Td>
                      <Td align="right" numeric>
                        {formatCount(entidad.contratos_total)}
                      </Td>
                      {/*
                      valor_total never appears without contratos_sin_valor --
                      the same rule as everywhere else, the same component.
                    */}
                      <ValorCell
                        medida={{
                          valor_total: entidad.valor_total,
                          contratos_sin_valor: entidad.contratos_sin_valor,
                        }}
                      />
                      <Td align="right">
                        <Link
                          href={entityHref(entidad.entidad_sk, anio)}
                          className="text-caption font-medium whitespace-nowrap text-brand-700 hover:underline"
                        >
                          Suppliers →
                        </Link>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </TableScroll>
        )}

        <footer className="border-t border-hairline px-5 py-4 text-caption text-muted">
          Any row on{" "}
          <Link
            className="text-brand-700 underline"
            href="/contratacion-directa"
          >
            direct contracting
          </Link>
          ,{" "}
          <Link className="text-brand-700 underline" href="/cierre-anual">
            year-end rush
          </Link>{" "}
          or{" "}
          <Link className="text-brand-700 underline" href="/ejecucion">
            reporting &amp; execution
          </Link>{" "}
          opens the same drill-down.
        </footer>
      </Card>
    </>
  );
}

const LEAD = (
  <p>
    For one entity in one year: who its largest suppliers were, and how
    concentrated its spending was.
  </p>
);

const CALLOUT = (
  <p>
    <strong className="font-semibold">
      There is no entity search endpoint
    </strong>{" "}
    — surrogate keys exist only inside ranking results, so this page borrows a
    list from the direct-contracting endpoint to give you a starting point.
    Browsing costs nothing; each entity you open runs a live query against the
    5,5M-row fact table, about 163 MiB.
  </p>
);
